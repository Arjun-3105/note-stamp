import { motion, type Variants } from "framer-motion";

type Assignment = {
  isCodingVideo?: boolean;
  title: string; description: string;
  track: "frontend" | "backend" | "fullstack";
  requirements?: string[]; checkpoints?: string[];
  hint: string; topic: string; starterIdea?: string;
  quiz?: { question: string; options: string[]; answerIndex: number }[];
};

const stagger: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.06 } } };
const row: Variants = {
  hidden: { opacity: 0, x: -8 },
  show:   { opacity: 1, x: 0, transition: { ease: "easeOut", duration: 0.4 } },
};

export default function AssignmentCard({ assignment }: { assignment: Assignment }) {
  const isCoding = assignment.isCodingVideo ?? true;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ease: [0.16, 1, 0.3, 1], duration: 0.5 }}
      className="rounded-lg border border-line bg-surface"
    >
      {/* Header */}
      <div className="border-b border-line px-6 py-5">
        <div className="mb-3 flex flex-wrap gap-2">
          <span className="chip">
            {assignment.topic}
          </span>
          <span className="chip capitalize">
            {isCoding ? assignment.track : "Knowledge check"}
          </span>
        </div>
        <h3 className="text-lg font-semibold tracking-tight text-fg">{assignment.title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-fg-2">{assignment.description}</p>
      </div>

      {isCoding ? (
        <>
          {/* Requirements */}
          <div className="border-b border-line px-6 py-5">
            <p className="mb-4 text-xs font-medium text-fg-3">Requirements</p>
            <motion.ul variants={stagger} initial="hidden" animate="show" className="space-y-3">
              {assignment.requirements?.map((r, i) => (
                <motion.li key={i} variants={row} className="flex items-start gap-3">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm bg-raised border border-line text-[11px] font-medium tabular-nums text-fg-3">
                    {i + 1}
                  </span>
                  <span className="text-sm text-fg-2">{r}</span>
                </motion.li>
              ))}
            </motion.ul>
          </div>

          {/* Checkpoints */}
          <div className="border-b border-line px-6 py-5">
            <p className="mb-4 text-xs font-medium text-fg-3">Checkpoints</p>
            <motion.ul variants={stagger} initial="hidden" animate="show" className="space-y-2">
              {assignment.checkpoints?.map((cp, i) => (
                <motion.li key={i} variants={row} className="flex items-start gap-3 text-sm text-fg-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-fg-3" />
                  {cp}
                </motion.li>
              ))}
            </motion.ul>
          </div>
        </>
      ) : (
        <div className="border-b border-line px-6 py-5">
          <p className="mb-4 text-xs font-medium text-fg-3">Knowledge quiz</p>
          <p className="text-sm text-fg-2">This content focuses on concepts rather than practical coding. You must pass a {assignment.quiz?.length || 3}-question knowledge quiz to earn your Proof of Learning NFT.</p>
        </div>
      )}

      {/* Footer */}
      <div className="px-6 py-5">
        {isCoding && assignment.starterIdea && (
          <div className="mb-3 rounded-md border border-line bg-raised px-4 py-3">
            <p className="mb-1 text-xs font-medium text-fg-2">Starter idea</p>
            <p className="text-sm text-fg-2">{assignment.starterIdea}</p>
          </div>
        )}
        {assignment.hint && (
          <div className="rounded-md border border-line bg-raised px-4 py-3">
            <p className="mb-1 text-xs font-medium text-fg-2">Hint</p>
            <p className="text-sm text-fg-2">{assignment.hint}</p>
          </div>
        )}
      </div>
    </motion.div>
  );
}

