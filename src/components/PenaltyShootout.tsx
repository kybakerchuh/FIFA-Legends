import React, { useRef, useState } from 'react';
import { CheckCircle2, Trophy, XCircle } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { OST_TOPICS, pickNextQuestion } from '../data/ostQuestions';
import { KitDef, MatchSummary, OstQuestion, TeamDef, TopicId } from '../types/game';
import { resolveContrastAwayTeam } from '../utils/kitContrast';
import { MathExpr, RichMathText } from './MathExpr';
import { QuestionDiagram } from './QuestionDiagram';

interface PenaltyShootoutProps {
  topicId: TopicId;
  homeKit: KitDef;
  opponent: TeamDef;
  onRecordAnswer: (topic: Exclude<TopicId, 'all'>, correct: boolean) => void;
  onComplete: (summary: MatchSummary) => void;
  onCancel: () => void;
}

export const PenaltyShootout: React.FC<PenaltyShootoutProps> = ({
  topicId,
  homeKit,
  opponent,
  onRecordAnswer,
  onComplete,
  onCancel,
}) => {
  const askedRef = useRef<Set<string>>(new Set());
  const [round, setRound] = useState(1);
  const [homeScore, setHomeScore] = useState(0);
  const [awayScore, setAwayScore] = useState(0);
  const [homeResults, setHomeResults] = useState<(boolean | null)[]>([null, null, null, null, null]);
  const [awayResults, setAwayResults] = useState<(boolean | null)[]>([null, null, null, null, null]);
  const [question, setQuestion] = useState<OstQuestion>(() => {
    const q = pickNextQuestion(topicId, askedRef.current);
    askedRef.current.add(q.id);
    return q;
  });
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [aimZone, setAimZone] = useState<'left' | 'center' | 'right'>('right');
  const [lastOutcome, setLastOutcome] = useState<string | null>(null);
  const [ostStats, setOstStats] = useState({ correct: 0, incorrect: 0 });

  const totalRounds = 5;
  const answered = selectedIdx !== null;
  const topicMeta = OST_TOPICS.find((t) => t.id === question.topic);
  const resolvedOpponent = resolveContrastAwayTeam(homeKit, opponent);

  const handleAnswer = (idx: number) => {
    if (answered) return;
    setSelectedIdx(idx);
    const isCorrect = idx === question.correctIndex;
    onRecordAnswer(question.topic, isCorrect);

    setOstStats((prev) => ({
      correct: prev.correct + (isCorrect ? 1 : 0),
      incorrect: prev.incorrect + (isCorrect ? 0 : 1),
    }));

    const oppSkill = Math.min(0.78, Math.max(0.42, opponent.rating / 115));
    const oppScored = Math.random() < oppSkill;

    const nextHome = [...homeResults];
    const nextAway = [...awayResults];
    nextHome[round - 1] = isCorrect;
    nextAway[round - 1] = oppScored;
    setHomeResults(nextHome);
    setAwayResults(nextAway);

    if (isCorrect) {
      soundEngine.goal();
      setHomeScore((s) => s + 1);
      setLastOutcome(`Top corner strike (${aimZone})! Goal scored — ${opponent.short} ${oppScored ? 'also converted' : 'missed their kick'}.`);
    } else {
      soundEngine.wrong();
      setLastOutcome(`Keeper saved your shot! ${opponent.short} ${oppScored ? 'scored their kick' : 'hit the post'}.`);
    }
    if (oppScored) setAwayScore((s) => s + 1);
  };

  const handleNext = () => {
    if (round >= totalRounds) {
      const won = homeScore > awayScore;
      const draw = homeScore === awayScore;
      onComplete({
        homeGoals: homeScore,
        awayGoals: awayScore,
        homeShots: totalRounds,
        awayShots: totalRounds,
        homePossessionPct: 50,
        ostCorrect: ostStats.correct,
        ostIncorrect: ostStats.incorrect,
        coinsEarned: (won ? 85 : draw ? 45 : 25) + ostStats.correct * 20,
        won,
        draw,
      });
      return;
    }

    const nextQ = pickNextQuestion(topicId, askedRef.current);
    askedRef.current.add(nextQ.id);
    setQuestion(nextQ);
    setSelectedIdx(null);
    setLastOutcome(null);
    setRound((r) => r + 1);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Shootout Header */}
      <div className="bg-[#14204a] border border-indigo-700/80 rounded-2xl p-5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="font-menu text-2xl font-bold text-white">OST Penalty Shootout</h2>
            <p className="text-xs text-indigo-200/85">
              Round {round} of {totalRounds} · Solve each Algebra 1 OST question to bury your penalty
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="font-menu px-3.5 py-2 rounded-xl bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-xs font-bold text-white transition-colors"
          >
            Back to Hub
          </button>
        </div>

        {/* Scoreboard & Kick Dots */}
        <div className="grid grid-cols-3 items-center gap-4 bg-[#0b1332]/85 border border-indigo-800 rounded-xl p-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: homeKit.primary }} />
              <span className="font-menu font-bold text-sm text-white">Your Squad</span>
            </div>
            <div className="flex gap-1.5">
              {homeResults.map((res, i) => (
                <span
                  key={i}
                  className={`w-4 h-4 rounded-full border ${
                    res === true
                      ? 'bg-emerald-500 border-emerald-400'
                      : res === false
                      ? 'bg-rose-500 border-rose-400'
                      : 'bg-indigo-900 border-indigo-700'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="text-center font-mono tabular-nums">
            <div className="text-3xl font-bold text-white">
              {homeScore} - {awayScore}
            </div>
            <div className="font-menu text-[11px] text-amber-300 font-bold">SHOOTOUT</div>
          </div>

          <div className="space-y-1.5 text-right">
            <div className="flex items-center justify-end gap-2">
              <span className="font-menu font-bold text-sm text-white">{opponent.name}</span>
              <span
                className="w-3 h-3 rounded-sm border"
                style={{
                  backgroundColor: resolvedOpponent.primary,
                  borderColor: resolvedOpponent.isWhiteClashKit
                    ? resolvedOpponent.accent
                    : 'rgba(255,255,255,0.2)',
                  borderWidth: resolvedOpponent.isWhiteClashKit ? '2px' : '1px',
                }}
              />
            </div>
            <div className="flex justify-end gap-1.5">
              {awayResults.map((res, i) => (
                <span
                  key={i}
                  className={`w-4 h-4 rounded-full border ${
                    res === true
                      ? 'bg-amber-400 border-amber-300'
                      : res === false
                      ? 'bg-indigo-700 border-indigo-600'
                      : 'bg-indigo-900 border-indigo-700'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Aim selector */}
        {!answered && (
          <div className="mt-4 flex items-center justify-between gap-3 text-xs text-indigo-200">
            <span className="font-menu font-bold">Select Kick Target:</span>
            <div className="flex gap-1.5 bg-[#0b1332] p-1 rounded-lg border border-indigo-800">
              {(['left', 'center', 'right'] as const).map((zone) => (
                <button
                  key={zone}
                  type="button"
                  onClick={() => setAimZone(zone)}
                  className={`font-menu px-3 py-1 rounded-md capitalize font-bold transition-colors ${
                    aimZone === zone
                      ? 'bg-cyan-400 text-indigo-950'
                      : 'text-indigo-200 hover:text-white'
                  }`}
                >
                  {zone}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Question Card */}
      <div className="bg-[#14204a] border border-indigo-700/80 rounded-2xl p-5 sm:p-6 shadow-xl">
        <div className="font-menu text-xs text-cyan-300 font-bold mb-2">
          {topicMeta?.title ?? question.topic}
        </div>
        <h3 className="text-lg sm:text-xl font-semibold text-white mb-3 break-words">{question.prompt}</h3>

        {question.math && (
          <div className="bg-[#0b1332] border border-indigo-800 rounded-xl px-4 py-3 mb-4 text-center text-xl font-semibold text-amber-200 break-words">
            <MathExpr expr={question.math} inline={false} />
          </div>
        )}

        {question.diagram && <QuestionDiagram spec={question.diagram} />}

        <div
          className={`grid gap-2.5 mt-4 ${
            question.choices.some((c) => c.trim().length > 26)
              ? 'grid-cols-1'
              : 'grid-cols-1 sm:grid-cols-2'
          }`}
        >
          {question.choices.map((c, idx) => {
            const letter = String.fromCharCode(65 + idx);
            let cls = 'bg-indigo-900/70 hover:bg-indigo-800 border-indigo-700 text-white';
            if (answered) {
              if (idx === question.correctIndex) cls = 'bg-emerald-950 border-emerald-500 text-emerald-100';
              else if (idx === selectedIdx) cls = 'bg-rose-950 border-rose-500 text-rose-100';
              else cls = 'bg-indigo-950/50 border-indigo-800/70 text-indigo-400';
            }
            return (
              <button
                key={idx}
                type="button"
                disabled={answered}
                onClick={() => handleAnswer(idx)}
                className={`w-full min-w-0 text-left px-4 py-3 rounded-xl border transition-all flex items-start gap-3 min-h-[52px] ${cls}`}
              >
                <span className="font-mono text-xs font-bold w-6 h-6 mt-0.5 rounded-md bg-[#0b1332]/80 flex items-center justify-center shrink-0">
                  {letter}
                </span>
                <span className="flex-1 min-w-0 break-words whitespace-normal text-sm font-medium leading-relaxed">
                  <MathExpr expr={c} />
                </span>
              </button>
            );
          })}
        </div>

        {answered && lastOutcome && (
          <div className="mt-4 space-y-3">
            <div
              className={`rounded-xl border p-3.5 text-sm ${
                selectedIdx === question.correctIndex
                  ? 'bg-emerald-950/60 border-emerald-600 text-emerald-100'
                  : 'bg-rose-950/60 border-rose-600 text-rose-100'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold mb-1">
                {selectedIdx === question.correctIndex ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400" />
                )}
                <span>{lastOutcome}</span>
              </div>
              <div className="text-xs sm:text-sm text-slate-100">
                <RichMathText text={question.explanation} />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleNext}
                className="font-menu inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
              >
                <Trophy className="w-4 h-4" />
                {round >= totalRounds ? 'Finish Shootout' : `Next Kick (${round + 1}/${totalRounds})`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
