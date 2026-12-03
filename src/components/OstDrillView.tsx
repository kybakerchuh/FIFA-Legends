import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Lightbulb, RotateCcw, XCircle } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { OST_QUESTIONS, OST_TOPICS, getQuestionsForTopic } from '../data/ostQuestions';
import { OstQuestion, TopicId, TopicStatEntry } from '../types/game';
import { MathExpr, RichMathText } from './MathExpr';
import { QuestionDiagram } from './QuestionDiagram';

interface OstDrillViewProps {
  selectedTopic: TopicId;
  onSelectTopic: (topic: TopicId) => void;
  topicStats: Record<string, TopicStatEntry>;
  onRecordAnswer: (topic: Exclude<TopicId, 'all'>, correct: boolean) => void;
}

export const OstDrillView: React.FC<OstDrillViewProps> = ({
  selectedTopic,
  onSelectTopic,
  topicStats,
  onRecordAnswer,
}) => {
  const pool = useMemo(() => getQuestionsForTopic(selectedTopic), [selectedTopic]);
  const [index, setIndex] = useState(0);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [showTip, setShowTip] = useState(false);
  const prevTopicRef = useRef(selectedTopic);

  if (prevTopicRef.current !== selectedTopic) {
    prevTopicRef.current = selectedTopic;
    if (index !== 0) setIndex(0);
    if (selectedChoice !== null) setSelectedChoice(null);
    if (showTip) setShowTip(false);
  }

  const question: OstQuestion = pool[index % pool.length];
  const answered = selectedChoice !== null;
  const topicMeta = OST_TOPICS.find((t) => t.id === question.topic);
  const useSingleColChoices = question.choices.some((c) => c.trim().length > 26);

  const handleChoose = (idx: number) => {
    if (answered) return;
    setSelectedChoice(idx);
    const correct = idx === question.correctIndex;
    if (correct) soundEngine.correct();
    else soundEngine.wrong();
    onRecordAnswer(question.topic, correct);
  };

  const handleNext = () => {
    setSelectedChoice(null);
    setShowTip(false);
    setIndex((i) => (i + 1) % pool.length);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-menu text-3xl font-extrabold text-white">Algebra 1 OST Playbook Drill</h2>
          <p className="text-sm text-indigo-200/85 mt-1">
            {OST_QUESTIONS.length} questions across all 10 Playbook topics · +15 match coins for every right answer
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-cyan-300">
          Question {(index % pool.length) + 1} of {pool.length} in current filter
        </div>
      </div>

      {/* Topic Selector Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
        {OST_TOPICS.map((topic) => {
          const active = selectedTopic === topic.id;
          const count = topic.id === 'all' ? OST_QUESTIONS.length : getQuestionsForTopic(topic.id).length;
          return (
            <button
              key={topic.id}
              type="button"
              onClick={() => {
                onSelectTopic(topic.id);
                setIndex(0);
                setSelectedChoice(null);
                setShowTip(false);
              }}
              className={`text-left p-3 rounded-xl border transition-all ${
                active
                  ? 'bg-cyan-500/20 border-cyan-400 text-white shadow-sm shadow-cyan-500/20'
                  : 'bg-[#14204a] border-indigo-700/80 text-indigo-100 hover:border-indigo-500'
              }`}
            >
              <div className="font-menu font-bold text-sm leading-snug break-words">{topic.shortTitle}</div>
              <div className="text-[11px] text-indigo-300/80 font-mono tabular-nums mt-1">
                {count} Questions
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Question Workspace */}
      <div className="bg-[#14204a] border border-indigo-700/80 rounded-2xl p-5 sm:p-7 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-300 mb-3">
          <span className="font-menu font-bold text-cyan-300">{topicMeta?.playbookSection}</span>
          <span className="font-mono tabular-nums">ID: {question.id.toUpperCase()}</span>
        </div>

        <h3 className="text-lg sm:text-xl font-semibold text-white mb-3 leading-snug break-words">
          {question.prompt}
        </h3>

        {question.math && (
          <div className="bg-[#0b1332] border border-indigo-800 rounded-xl px-4 py-4 mb-4 text-center text-xl sm:text-2xl font-semibold text-amber-200 break-words">
            <MathExpr expr={question.math} inline={false} />
          </div>
        )}

        {question.diagram && <QuestionDiagram spec={question.diagram} />}

        <div className={`grid gap-3 mt-4 ${useSingleColChoices ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {question.choices.map((choice, idx) => {
            const letter = String.fromCharCode(65 + idx);
            let cls = 'bg-indigo-900/70 hover:bg-indigo-800 border-indigo-700 text-white';
            if (answered) {
              if (idx === question.correctIndex) cls = 'bg-emerald-950 border-emerald-500 text-emerald-100';
              else if (idx === selectedChoice) cls = 'bg-rose-950 border-rose-500 text-rose-100';
              else cls = 'bg-indigo-950/50 border-indigo-800/70 text-indigo-400';
            }
            return (
              <button
                key={idx}
                type="button"
                disabled={answered}
                onClick={() => handleChoose(idx)}
                className={`w-full min-w-0 text-left px-4 py-3.5 rounded-xl border transition-all flex items-start gap-3 min-h-[54px] ${cls}`}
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

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {!answered ? (
            <button
              type="button"
              onClick={() => setShowTip((s) => !s)}
              className="font-menu inline-flex items-center gap-1.5 text-xs font-bold text-amber-300 hover:text-amber-200"
            >
              <Lightbulb className="w-4 h-4" />
              {showTip ? 'Hide Playbook Strategy' : 'Show Playbook Strategy'}
            </button>
          ) : (
            <div className="w-full space-y-3">
              <div
                className={`rounded-xl border p-4 text-sm ${
                  selectedChoice === question.correctIndex
                    ? 'bg-emerald-950/60 border-emerald-600 text-emerald-100'
                    : 'bg-rose-950/60 border-rose-600 text-rose-100'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold mb-1">
                  {selectedChoice === question.correctIndex ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>Correct! +15 Coins</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4 text-rose-400" />
                      <span>Not quite — check the Playbook solution</span>
                    </>
                  )}
                </div>
                <div className="text-slate-100 text-xs sm:text-sm">
                  <RichMathText text={question.explanation} />
                </div>
              </div>
              <div className="flex justify-between items-center">
                <button
                  type="button"
                  onClick={() => {
                    setIndex(0);
                    setSelectedChoice(null);
                    setShowTip(false);
                  }}
                  className="font-menu inline-flex items-center gap-1.5 text-xs text-indigo-300 hover:text-white"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restart Topic Set
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  className="font-menu inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
                >
                  Next Question
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {showTip && !answered && (
          <div className="mt-3 rounded-xl bg-amber-500/15 border border-amber-400/50 px-4 py-3 text-xs text-amber-100">
            <MathExpr expr={question.playbookTip} />
          </div>
        )}
      </div>
    </div>
  );
};
