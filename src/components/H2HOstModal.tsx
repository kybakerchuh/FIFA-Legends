import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Lightbulb,
  Loader2,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import { OST_TOPICS } from '../data/ostQuestions';
import { H2HGateState, H2HRole, OstQuestion } from '../types/game';
import { MathExpr, RichMathText } from './MathExpr';
import { QuestionDiagram } from './QuestionDiagram';

interface H2HOstModalProps {
  question: OstQuestion;
  gate: H2HGateState;
  role: H2HRole;
  myName: string;
  opponentName: string;
  onSubmitAnswer: (correct: boolean) => void;
  onAcceptContinue: (correct: boolean) => void;
  onLeaveMatch?: () => void;
  acceptPending?: boolean;
  syncError?: string | null;
}

export const H2HOstModal: React.FC<H2HOstModalProps> = ({
  question,
  gate,
  role,
  myName,
  opponentName,
  onSubmitAnswer,
  onAcceptContinue,
  onLeaveMatch,
  acceptPending = false,
  syncError = null,
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [showTip, setShowTip] = useState(false);

  useEffect(() => {
    setSelectedIdx(null);
    setShowTip(false);
  }, [gate.roundId, question.id]);

  const myDone = role === 'host' ? gate.hostDone : gate.guestDone;
  const myAccepted = role === 'host' ? gate.hostAccepted : gate.guestAccepted;
  const oppDone = role === 'host' ? gate.guestDone : gate.hostDone;
  const oppAccepted = role === 'host' ? gate.guestAccepted : gate.hostAccepted;

  const answered = selectedIdx !== null || myDone;
  const isCorrect =
    selectedIdx !== null
      ? selectedIdx === question.correctIndex
      : role === 'host'
      ? gate.hostCorrect
      : gate.guestCorrect;

  const topicMeta = OST_TOPICS.find((t) => t.id === question.topic);
  const useSingleColChoices = question.choices.some((c) => c.trim().length > 26);

  const contextTitle =
    gate.mode === 'warmup'
      ? 'H2H Kickoff Warmup'
      : gate.mode === 'halftime'
      ? 'H2H Halftime Team Talk'
      : 'H2H OST Power Play';

  const rewardLabel =
    gate.mode === 'warmup'
      ? 'Win +15s Kickoff Boost for your squad'
      : gate.mode === 'halftime'
      ? 'Win +16s Half-2 Surge for your squad'
      : 'Win Golden Shot Boost for your squad';

  const handleSelect = (idx: number) => {
    if (answered) return;
    setSelectedIdx(idx);
    onSubmitAnswer(idx === question.correctIndex);
  };

  const myStatusLabel = myAccepted
    ? 'Accepted & Ready'
    : answered
    ? 'Completed — Accept to Continue'
    : 'Solving...';

  const oppStatusLabel = oppAccepted
    ? 'Accepted & Ready'
    : oppDone
    ? 'Completed — Accepting...'
    : 'Solving...';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#070b1a]/90 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-[#14204a] border border-indigo-600/80 rounded-2xl shadow-2xl p-5 sm:p-6 my-auto">
        {/* Dual-Player Readiness Status Strip */}
        <div className="bg-[#0b1332]/85 border border-indigo-800 rounded-xl p-3 mb-4">
          <div className="flex items-center justify-between gap-2 text-[11px] text-indigo-300 mb-2">
            <span className="font-menu inline-flex items-center gap-1.5 font-bold text-cyan-300">
              <Users className="w-3.5 h-3.5" />
              Match Paused — Both players must complete &amp; accept to continue
            </span>
            {onLeaveMatch && (
              <button
                type="button"
                onClick={onLeaveMatch}
                className="font-menu text-[11px] font-bold text-indigo-300 hover:text-rose-300 transition-colors shrink-0"
              >
                Leave Match
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div
              className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 rounded-lg border min-w-0 ${
                myAccepted
                  ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-200'
                  : answered
                  ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                  : 'bg-[#14204a] border-indigo-800 text-indigo-100'
              }`}
            >
              <span className="font-bold break-words min-w-0">{myName} (You)</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] leading-tight break-words">
                {myAccepted ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                )}
                <span>{myStatusLabel}</span>
              </span>
            </div>

            <div
              className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 rounded-lg border min-w-0 ${
                oppAccepted
                  ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-200'
                  : oppDone
                  ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                  : 'bg-[#14204a] border-indigo-800 text-indigo-100'
              }`}
            >
              <span className="font-bold break-words min-w-0">{opponentName}</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] leading-tight break-words">
                {oppAccepted ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-300 shrink-0" />
                )}
                <span>{oppStatusLabel}</span>
              </span>
            </div>
          </div>
        </div>

        {/* Header Metadata */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-300 mb-3">
          <div className="flex items-center gap-2">
            <span className="font-menu font-bold text-cyan-300">{contextTitle}</span>
            <span aria-hidden="true">·</span>
            <span>{topicMeta?.title ?? question.topic}</span>
          </div>
          <div className="font-mono tabular-nums text-amber-300">{rewardLabel}</div>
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

        {/* Hint or Explanation + Dual Accept Prompt */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {!answered ? (
            <button
              type="button"
              onClick={() => setShowTip((s) => !s)}
              className="font-menu inline-flex items-center gap-1.5 text-xs font-bold text-amber-300 hover:text-amber-200 transition-colors"
            >
              <Lightbulb className="w-4 h-4" />
              {showTip ? 'Hide Playbook Hint' : 'Show Playbook Hint'}
            </button>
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
                      <span>Locked In! Boost Earned for Your Squad</span>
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

              {syncError && (
                <div className="rounded-lg bg-rose-950/70 border border-rose-500/70 px-3 py-2 text-xs text-rose-200">
                  {syncError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-indigo-200">
                  {myAccepted
                    ? `Waiting for ${opponentName} to finish & accept...`
                    : 'Review complete — accept to ready your squad:'}
                </span>

                {!myAccepted ? (
                  <button
                    type="button"
                    disabled={acceptPending}
                    onClick={() => onAcceptContinue(isCorrect)}
                    className="font-menu inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-70 text-indigo-950 font-extrabold text-sm transition-colors"
                  >
                    {acceptPending ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Confirming...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        {syncError ? 'Retry Accept & Continue Match' : 'Accept & Continue Match'}
                      </>
                    )}
                  </button>
                ) : (
                  <div className="font-menu inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-900 border border-cyan-400/50 text-cyan-200 font-bold text-sm">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Ready — Waiting for {opponentName}
                  </div>
                )}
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
