import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lightbulb, Sparkles, XCircle } from 'lucide-react';
import { OST_TOPICS } from '../data/ostQuestions';
import { OstQuestion } from '../types/game';
import { MathExpr, RichMathText } from './MathExpr';
import { QuestionDiagram } from './QuestionDiagram';

interface OstQuestionModalProps {
  question: OstQuestion;
  contextTitle: string;
  rewardLabel: string;
  streak: number;
  onAnswered: (correct: boolean) => void;
  onContinue: () => void;
  onSkip?: () => void;
}

export const OstQuestionModal: React.FC<OstQuestionModalProps> = ({
  question,
  contextTitle,
  rewardLabel,
  streak,
  onAnswered,
  onContinue,
  onSkip,
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [showTip, setShowTip] = useState(false);

  useEffect(() => {
    setSelectedIdx(null);
    setShowTip(false);
  }, [question.id]);

  const answered = selectedIdx !== null;
  const isCorrect = selectedIdx === question.correctIndex;
  const topicMeta = OST_TOPICS.find((t) => t.id === question.topic);
  const useSingleColChoices = question.choices.some((c) => c.trim().length > 26);

  const handleSelect = (idx: number) => {
    if (answered) return;
    setSelectedIdx(idx);
    onAnswered(idx === question.correctIndex);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#070b1a]/85 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-[#14204a] border border-indigo-600/80 rounded-2xl shadow-2xl p-5 sm:p-6 my-auto">
        {/* Header Metadata (no pills) */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-300 mb-3">
          <div className="flex items-center gap-2">
            <span className="font-menu font-bold text-cyan-300">{contextTitle}</span>
            <span aria-hidden="true">·</span>
            <span>{topicMeta?.title ?? question.topic}</span>
          </div>
          <div className="flex items-center gap-3 font-mono tabular-nums">
            <span className="text-amber-300">{rewardLabel}</span>
            {streak > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-300">Streak {streak}</span>
              </>
            )}
          </div>
        </div>

        {/* Question Prompt */}
        <h3 className="text-lg sm:text-xl font-semibold text-white leading-snug mb-3 break-words">
          {question.prompt}
        </h3>

        {/* Main Math Expression */}
        {question.math && (
          <div className="bg-[#0b1332] border border-indigo-800 rounded-xl px-4 py-3 mb-4 text-center text-xl sm:text-2xl font-semibold text-amber-200 break-words">
            <MathExpr expr={question.math} inline={false} />
          </div>
        )}

        {/* Optional Chart / Diagram */}
        {question.diagram && <QuestionDiagram spec={question.diagram} />}

        {/* Choices */}
        <div className={`grid gap-2.5 mt-4 ${useSingleColChoices ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {question.choices.map((choice, idx) => {
            const letter = String.fromCharCode(65 + idx);
            let btnClass =
              'bg-indigo-900/70 hover:bg-indigo-800 border-indigo-700 text-white';

            if (answered) {
              if (idx === question.correctIndex) {
                btnClass = 'bg-emerald-950/90 border-emerald-500 text-emerald-100';
              } else if (idx === selectedIdx) {
                btnClass = 'bg-rose-950/90 border-rose-500 text-rose-100';
              } else {
                btnClass = 'bg-indigo-950/50 border-indigo-800/70 text-indigo-400';
              }
            }

            return (
              <button
                key={idx}
                onClick={() => handleSelect(idx)}
                disabled={answered}
                className={`w-full min-w-0 text-left px-4 py-3 rounded-xl border transition-all flex items-start gap-3 min-h-[52px] ${btnClass}`}
              >
                <span className="font-mono text-xs font-bold w-6 h-6 mt-0.5 rounded-md bg-[#0b1332]/80 flex items-center justify-center shrink-0">
                  {letter}
                </span>
                <span className="flex-1 min-w-0 break-words whitespace-normal text-sm sm:text-base font-medium leading-relaxed">
                  <MathExpr expr={choice} />
                </span>
              </button>
            );
          })}
        </div>

        {/* Playbook Tip Toggle & Explanation */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {!answered ? (
            <>
              <button
                type="button"
                onClick={() => setShowTip((s) => !s)}
                className="font-menu inline-flex items-center gap-1.5 text-xs font-bold text-amber-300 hover:text-amber-200 transition-colors"
              >
                <Lightbulb className="w-4 h-4" />
                {showTip ? 'Hide Playbook Hint' : 'Show Playbook Hint'}
              </button>
              {onSkip && (
                <button
                  type="button"
                  onClick={onSkip}
                  className="font-menu text-xs font-bold text-indigo-300 hover:text-white transition-colors"
                >
                  Skip Warmup & Kick Off
                </button>
              )}
            </>
          ) : (
            <div className="w-full space-y-3">
              <div
                className={`rounded-xl border p-3.5 text-sm ${
                  isCorrect
                    ? 'bg-emerald-950/60 border-emerald-600/80 text-emerald-100'
                    : 'bg-rose-950/60 border-rose-600/80 text-rose-100'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold mb-1">
                  {isCorrect ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Locked In! Boost Activated</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>Incorrect — Review the Playbook Step</span>
                    </>
                  )}
                </div>
                <div className="text-slate-100 text-xs sm:text-sm">
                  <RichMathText text={question.explanation} />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onContinue}
                  className="font-menu inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  Back to Pitch
                </button>
              </div>
            </div>
          )}
        </div>

        {showTip && !answered && (
          <div className="mt-3 rounded-xl bg-amber-500/15 border border-amber-400/50 px-3.5 py-2.5 text-xs text-amber-100">
            <MathExpr expr={question.playbookTip} />
          </div>
        )}
      </div>
    </div>
  );
};
