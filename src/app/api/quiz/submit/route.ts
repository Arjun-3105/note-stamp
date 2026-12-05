import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { getSource } from '@/lib/db/sources';
import {
  getQuizForUser,
  claimQuizSubmission,
  createQuizAttemptForQuiz,
  setQuizAttempt,
  reopenQuizSubmission,
  getBestRepoAssessment,
} from '@/lib/db/quizzes';
import { createBadge, getBadgeByIdempotencyKey, updateBadgeFields } from '@/lib/db/badges';
import { gradeQuiz, finalScore, CERT_THRESHOLD } from '@/lib/credentials/quiz';

const BodySchema = z.object({
  quizId: z.string().uuid(),
  answers: z.record(z.string(), z.number().int().min(-1).max(3)),
  honorAccepted: z.literal(true),
});

/**
 * POST /api/quiz/submit
 * Grades a stored quiz against its server-held answer key. The browser never
 * sees the key before this call, and nothing about the score, the practical
 * assignment or the questions is taken from the request.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = BodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      const honorMissing = parsed.error.issues.some(i => i.path[0] === 'honorAccepted');
      return NextResponse.json(
        { error: honorMissing ? 'You must accept the honor pledge to submit.' : 'quizId and answers are required.' },
        { status: 400 }
      );
    }
    const { quizId, answers } = parsed.data;

    const quiz = await getQuizForUser(quizId, userId);
    if (!quiz) return NextResponse.json({ error: 'Quiz not found' }, { status: 404 });
    if (quiz.status !== 'open') {
      return NextResponse.json({ error: 'This quiz was already submitted. Generate a new quiz to retry.', code: 'ALREADY_SUBMITTED' }, { status: 409 });
    }
    if (new Date(quiz.expiresAt).getTime() < Date.now()) {
      return NextResponse.json({ error: 'This quiz expired. Generate a new quiz to retry.', code: 'EXPIRED' }, { status: 410 });
    }

    const source = await getSource(quiz.sourceId);
    if (!source || source.userId !== userId) return NextResponse.json({ error: 'Source not found' }, { status: 404 });

    // Practical evidence comes only from the server-side repo assessment.
    const assessment = quiz.isCoding ? await getBestRepoAssessment(quizId, userId) : null;

    // Claim the quiz last so a failed lookup above does not burn the attempt.
    const claimed = await claimQuizSubmission(quizId, userId);
    if (!claimed) {
      return NextResponse.json({ error: 'This quiz was already submitted.', code: 'ALREADY_SUBMITTED' }, { status: 409 });
    }

    const grade = gradeQuiz(claimed.questions, answers);
    const { score, gate } = finalScore(grade.theoryScore, claimed.isCoding, assessment);
    const passed = score >= CERT_THRESHOLD;

    let attempt;
    try {
      attempt = await createQuizAttemptForQuiz({
        quizId,
        sourceId: quiz.sourceId,
        userId,
        questions: claimed.questions,
        answers: claimed.questions.map(q => grade.results.find(r => r.questionId === q.id)?.userAnswer ?? -1),
        score,
      });
    } catch (err) {
      // Nothing was recorded: give the attempt back instead of burning it.
      console.error('[quiz/submit] could not store attempt:', err);
      await reopenQuizSubmission(quizId, userId);
      return NextResponse.json({ error: 'Could not save your answers. Please submit again.', code: 'RETRY' }, { status: 503 });
    }
    await setQuizAttempt(quizId, attempt.$id);

    // One certification badge per (user, source). A better passing score on a
    // badge that is not minted yet replaces the evidence; minted badges are frozen.
    let badge: { id: string; title: string; mintStatus: string } | null = null;
    if (passed) {
      const topic = claimed.topic || source.title || 'Certification';
      const idempotencyKey = `cert:${userId}:${quiz.sourceId}`;
      try {
        const existing = await getBadgeByIdempotencyKey(idempotencyKey);
        if (!existing) {
          const created = await createBadge({
            userId,
            type: 'skill',
            title: `Certified: ${topic}`,
            skill: topic,
            sourceId: quiz.sourceId,
            workspaceId: source.workspaceId,
            evidenceIds: [attempt.$id],
            score,
            idempotencyKey,
          });
          badge = { id: created.$id, title: created.title, mintStatus: 'none' };
        } else {
          const mintable = (existing.mintStatus ?? 'none') === 'none' || existing.mintStatus === 'failed';
          if (mintable && !existing.tokenId && score >= existing.score) {
            await updateBadgeFields(existing.$id, { score, evidenceIds: JSON.stringify([attempt.$id]) });
          }
          badge = { id: existing.$id, title: existing.title, mintStatus: existing.mintStatus ?? 'none' };
        }
      } catch (e) {
        console.error('[quiz/submit] badge create failed', e);
      }
    }

    try {
      const { upsertMastery } = await import('@/lib/db/mastery');
      await upsertMastery({
        studentId: userId,
        workspaceId: source.workspaceId,
        conceptId: quiz.sourceId,
        masteryScore: score / 100,
        stability: Math.max(1, Math.round((score / 100) * 14)),
        sourceOfMastery: 'quiz',
      });
    } catch {}

    return NextResponse.json({
      quizId,
      attemptId: attempt.$id,
      theoryScore: grade.theoryScore,
      finalScore: score,
      passed,
      certificateEligible: passed,
      assignmentGate: gate,
      assignmentScore: assessment?.score ?? null,
      threshold: CERT_THRESHOLD,
      total: grade.total,
      correct: grade.correct,
      results: grade.results,
      badge,
      message: passed
        ? `Certified with ${score}%. You can now mint this credential.`
        : gate === 'missing'
          ? `Theory ${grade.theoryScore}%. Verify your practical assignment repo to complete certification.`
          : gate === 'failed'
            ? `Score ${score}%. The practical assignment must pass (70%+) to certify.`
            : `Score ${score}%. You need ${CERT_THRESHOLD}% to certify. Review the weak concepts and retry.`,
    });
  } catch (e) {
    console.error('[quiz/submit] error', e);
    return NextResponse.json({ error: 'Failed to submit quiz' }, { status: 500 });
  }
}
