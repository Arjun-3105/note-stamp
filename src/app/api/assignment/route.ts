import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { callAI, formatAIErrorResponse } from "@/lib/ai";
import { parseAiJson } from "@/lib/json";
import { guardAI } from "@/lib/ai-guard";
import { verifySourceAccess } from "@/lib/auth/workspace";
import { buildSourceCoverageContext } from "@/lib/source-chunks";

export const maxDuration = 60;

const BodySchema = z.object({
  sourceId: z.string().uuid().optional(),
  transcript: z.string().max(200_000).optional(),
}).refine(b => b.sourceId || (b.transcript && b.transcript.trim().length > 0));

/**
 * POST /api/assignment { sourceId } | { transcript }
 * Prefer sourceId: the content then comes from the caller's own stored source
 * (whole-source coverage) instead of an arbitrary client-supplied blob.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = BodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Transcript is required" }, { status: 400 });
    }

    let transcript = parsed.data.transcript ?? "";
    if (parsed.data.sourceId) {
      try {
        await verifySourceAccess(parsed.data.sourceId, userId);
      } catch {
        return NextResponse.json({ error: "Source not found" }, { status: 404 });
      }
      transcript = (await buildSourceCoverageContext(parsed.data.sourceId, 12_000)) || transcript;
      if (!transcript) return NextResponse.json({ error: "Source has no content yet" }, { status: 409 });
    }

    const guard = await guardAI(userId, "generation");
    if (!guard.ok) return guard.response;

    const excerpt = transcript.slice(0, 12_000);

    const prompt = `
You are a strict technical instructor. Analyze this video transcript and determine whether it primarily teaches a practical coding tutorial (hands-on) or general/theoretical concepts (e.g., career advice, tech news, soft skills).

If it is a hands-on coding tutorial, set "isCodingVideo": true and design ONE practical coding assignment that forces the learner to use the SPECIFIC techniques taught in the video.
If it is NOT a hands-on coding tutorial (e.g. it's Physics, Math, Chemistry, or general knowledge), set "isCodingVideo": false and design ONE Knowledge Quiz based on the key concepts in the video.

IMPORTANT: Return ONLY valid JSON. Ensure all keys are quoted with double quotes. Escape any internal quotes in values.
Expected Format:
{
  "isCodingVideo": boolean,
  "title": "Assignment title",
  "description": "3-4 sentences description (If STEM, mention that the quiz includes numerical applications)",
  "track": "frontend | backend | fullstack",
  "requirements": [ "string" ], // ONLY if isCodingVideo is true — high-level functional requirements
  "checkpoints": [ "string" ], // ONLY if isCodingVideo is true — AUTOMATED SCAN CHECKPOINTS (see rules below)
  "hint": "string",
  "topic": "string", // the main SUBJECT of the video — e.g. "React Hooks", "Calculus Integration", "Quantum Mechanics". NEVER write "Quiz", "Assignment", or "Coding Challenge" here.
  "starterIdea": "string", // ONLY if isCodingVideo is true
  "quiz": [ // ONLY if isCodingVideo is false
    {
      "question": "string",
      "options": ["string", "string", "string", "string"],
      "answerIndex": number
    }
  ]
}

Rules for coding assignments (isCodingVideo = true):
- Requirements (4-5 items): high-level features the project must have. Name EXACT hooks, methods, patterns from the video.
- Checkpoints (5-7 items): MACHINE-VERIFIABLE checks an AI can run against the raw source code.
  Each checkpoint must be a CONCRETE grep-style question such as:
  · "File index.html exists with a <form> element containing at least 2 <input> fields"
  · "A CSS rule using flexbox or grid is applied to the form layout"
  · "JavaScript file contains an addEventListener call for the 'submit' event"
  · "Form prevents default submission with event.preventDefault()"
  · "At least one input field has the 'required' attribute set"
  · "A fetch() or XMLHttpRequest call is present for sending form data"
  · "Error message element is shown or hidden based on validation result"
  Checkpoints must be specific enough that a code reviewer can say YES or NO by reading the files.
- Frontend assignments: must produce a visible interactive UI
- Backend assignments: must specify exact endpoints and HTTP methods
- Result must be valid JSON only

Transcript (${transcript.length} chars total):
${excerpt}
`;

    const result = await callAI({
      systemPrompt: 'You are a strict technical instructor. Return ONLY valid JSON.',
      userPrompt: prompt,
      jsonMode: true,
      maxTokens: 2048,
      tier: 'fast',
      usage: { userId, route: 'assignment' },
    });
    const data = parseAiJson<{
      isCodingVideo: boolean;
      title: string;
      description: string;
      track: "frontend" | "backend" | "fullstack";
      requirements?: string[];
      checkpoints?: string[];
      hint: string;
      topic: string;
      starterIdea?: string;
      quiz?: { question: string; options: string[]; answerIndex: number }[];
    }>(result.content);

    if (!data || typeof data.title !== "string") {
      return NextResponse.json({ error: "Failed to generate assignment" }, { status: 502 });
    }
    if (Array.isArray(data.quiz)) {
      data.quiz = data.quiz.filter(q =>
        q && typeof q.question === "string" && Array.isArray(q.options) && q.options.length >= 2 &&
        typeof q.answerIndex === "number" && q.answerIndex >= 0 && q.answerIndex < q.options.length
      );
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("[assignment]", error);
    const { response, status } = formatAIErrorResponse(error, "Failed to generate assignment");
    return NextResponse.json(response, { status });
  }
}

