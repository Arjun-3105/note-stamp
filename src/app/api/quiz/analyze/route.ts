import { callAI, formatAIErrorResponse } from "@/lib/ai";
import { parseAiJson } from "@/lib/json";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { guardAI } from "@/lib/ai-guard";

export const maxDuration = 60;

interface AnalyzedQuestion {
  question: string;
  options: string[];
  correctAnswerIndex: number;
  yourAnswerIndex?: number;
  isCorrect: boolean;
}

/** Coerce the client payload into a bounded, well-typed shape so a malformed entry can't crash the prompt builder. */
function sanitizeQuestion(raw: unknown): AnalyzedQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const q = raw as Record<string, unknown>;
  const question = typeof q.question === "string" ? q.question.slice(0, 1500) : "";
  if (!question) return null;
  const options = Array.isArray(q.options)
    ? q.options.filter((o): o is string => typeof o === "string").slice(0, 6).map(o => o.slice(0, 400))
    : [];
  const idx = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < options.length ? v : undefined);
  const correctAnswerIndex = idx(q.correctAnswerIndex ?? q.correctIndex);
  const yourAnswerIndex = idx(q.yourAnswerIndex);
  const isCorrect = typeof q.isCorrect === "boolean"
    ? q.isCorrect
    : correctAnswerIndex !== undefined && yourAnswerIndex === correctAnswerIndex;
  return { question, options, correctAnswerIndex: correctAnswerIndex ?? -1, yourAnswerIndex, isCorrect };
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const topic = typeof body.topic === "string" ? body.topic.slice(0, 200) : "";
    const questions: AnalyzedQuestion[] = Array.isArray(body.questions)
      ? body.questions.slice(0, 40).map(sanitizeQuestion).filter((q: AnalyzedQuestion | null): q is AnalyzedQuestion => q !== null)
      : [];

    if (!topic || !questions.length) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const guard = await guardAI(userId, "generation");
    if (!guard.ok) return guard.response;

    const wrongQuestions = questions.filter(q => !q.isCorrect);
    const rightQuestions = questions.filter(q => q.isCorrect);
    const score = Math.round((rightQuestions.length / questions.length) * 100);

    const wrongSummary = wrongQuestions
      .map(q =>
        `Q: ${q.question}\n  Correct: ${q.options[q.correctAnswerIndex] ?? "(not provided)"}\n  Student answered: ${q.yourAnswerIndex !== undefined ? q.options[q.yourAnswerIndex] : "skipped"}`
      )
      .join("\n\n");

    const rightSummary = rightQuestions
      .map(q => q.question)
      .join("; ");

    const prompt = `
You are an expert learning coach analyzing a student's MCQ quiz performance on the topic: "${topic}".

Score: ${score}/100
Correct: ${rightQuestions.length}/${questions.length}

Questions answered WRONG:
${wrongSummary || "None — perfect score!"}

Questions answered CORRECTLY: ${rightSummary || "None"}

Your task: Generate a personalized learning analysis to help the student improve.

Return ONLY valid JSON in this exact format:
{
  "overallFeedback": "2-3 sentences of honest, encouraging personalized feedback based on their specific performance",
  "weaknesses": [
    {
      "concept": "short concept name extracted from the question",
      "why": "concise explanation of why the correct answer is right and why students often get this wrong",
      "studyTip": "specific actionable tip: what to read/practice to master this concept"
    }
  ],
  "strengths": ["specific thing they clearly understand, derived from questions they got right"],
  "nextTopic": "the single most important topic they should study next based on their gaps"
}

Rules:
- "weaknesses" array should have one entry per wrong question (keep it to max 6 even if more wrong)
- If all answers are correct, weaknesses = [] and give a perfect-score message in overallFeedback
- Be specific about concepts, not generic
- strengths should be derived from right questions, max 3 items
`;

    const result = await callAI({
      systemPrompt: 'You are an expert learning coach. Return ONLY valid JSON.',
      userPrompt: prompt.slice(0, 30000),
      jsonMode: true,
      tier: 'fast',
      maxTokens: 1500,
      usage: { userId, route: 'quiz/analyze' },
    });
    const data = parseAiJson<Record<string, unknown>>(result.content);
    if (!data || typeof data.overallFeedback !== "string") {
      return NextResponse.json({ error: "Failed to analyze quiz" }, { status: 502 });
    }
    return NextResponse.json({
      ...data,
      weaknesses: Array.isArray(data.weaknesses) ? data.weaknesses.slice(0, 6) : [],
      strengths: Array.isArray(data.strengths) ? data.strengths.slice(0, 3) : [],
    });
  } catch (error) {
    console.error("[quiz/analyze]", error);
    const { response, status } = formatAIErrorResponse(error, "Failed to analyze quiz");
    return NextResponse.json(response, { status });
  }
}

