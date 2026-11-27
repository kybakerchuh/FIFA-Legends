import React from 'react';
import { Award, LogIn, Trophy } from 'lucide-react';
import { LeaderboardEntry, UserProfile } from '../types/game';

interface LeaderboardViewProps {
  entries: LeaderboardEntry[];
  loading: boolean;
  currentUid: string | null;
  profile: UserProfile;
  onSignIn: () => void;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  entries,
  loading,
  currentUid,
  profile,
  onSignIn,
}) => {
  const totalAns = profile.correctCount + profile.incorrectCount;
  const userAcc = totalAns > 0 ? Math.round((profile.correctCount / totalAns) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-menu text-3xl font-extrabold text-white">Top Players Leaderboard</h2>
          <p className="text-sm text-indigo-200/85 mt-1">
            Ranked by OST mastery, match victories, streaks, and earned trophies.
          </p>
        </div>

        {!currentUid && (
          <button
            type="button"
            onClick={onSignIn}
            className="font-menu inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
          >
            <LogIn className="w-4 h-4" />
            Sign in with Google to Post Your Score
          </button>
        )}
      </div>

      {/* Your Overall Record Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-[#14204a] border border-indigo-700/80 rounded-xl p-4 shadow-lg">
          <div className="font-menu text-xs text-indigo-200">Overall Correct</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-emerald-400 mt-1">
            {profile.correctCount}
          </div>
        </div>
        <div className="bg-[#14204a] border border-indigo-700/80 rounded-xl p-4 shadow-lg">
          <div className="font-menu text-xs text-indigo-200">Overall Incorrect</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-rose-400 mt-1">
            {profile.incorrectCount}
          </div>
        </div>
        <div className="bg-[#14204a] border border-indigo-700/80 rounded-xl p-4 shadow-lg">
          <div className="font-menu text-xs text-indigo-200">OST Accuracy</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-amber-300 mt-1">
            {userAcc}%
          </div>
        </div>
        <div className="bg-[#14204a] border border-indigo-700/80 rounded-xl p-4 shadow-lg">
          <div className="font-menu text-xs text-indigo-200">Best Streak</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-cyan-300 mt-1">
            {profile.bestStreak}
          </div>
        </div>
      </div>

      {/* Leaderboard Table */}
      <div className="bg-[#14204a] border border-indigo-700/80 rounded-2xl overflow-hidden shadow-xl">
        {loading ? (
          <div className="p-8 text-center text-sm text-indigo-200">Loading global standings...</div>
        ) : entries.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Trophy className="w-8 h-8 text-amber-300 mx-auto" />
            <div className="font-menu text-base font-bold text-white">No ranked players yet</div>
            <p className="text-xs text-indigo-300">
              Sign in with Google and answer OST questions or win matches to claim #1.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-indigo-800 text-xs text-indigo-300 bg-[#0b1332]/85 font-menu">
                  <th className="py-3 px-4 font-bold">Rank</th>
                  <th className="py-3 px-4 font-bold">Player</th>
                  <th className="py-3 px-4 font-bold">Division</th>
                  <th className="py-3 px-4 font-bold text-right">Correct</th>
                  <th className="py-3 px-4 font-bold text-right">Incorrect</th>
                  <th className="py-3 px-4 font-bold text-right">Accuracy</th>
                  <th className="py-3 px-4 font-bold text-right">Wins</th>
                  <th className="py-3 px-4 font-bold text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-indigo-800/70 text-sm">
                {entries.map((entry, idx) => {
                  const isYou = currentUid === entry.uid;
                  return (
                    <tr
                      key={entry.uid}
                      className={isYou ? 'bg-cyan-500/15' : 'hover:bg-indigo-800/40'}
                    >
                      <td className="py-3 px-4 font-mono tabular-nums font-bold text-indigo-100">
                        #{idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          {entry.photoURL ? (
                            <img
                              src={entry.photoURL}
                              alt={entry.displayName}
                              referrerPolicy="no-referrer"
                              className="w-7 h-7 rounded-full object-cover border border-indigo-600"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-full bg-indigo-800 border border-indigo-600 flex items-center justify-center text-xs font-bold text-cyan-300">
                              {entry.displayName.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <span className="font-semibold text-white truncate max-w-[180px]">
                            {entry.displayName}
                            {isYou && ' (You)'}
                          </span>
                          {entry.trophiesCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-xs text-amber-300 font-mono tabular-nums">
                              <Award className="w-3.5 h-3.5" />
                              {entry.trophiesCount}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-indigo-200">{entry.division}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400 font-semibold">
                        {entry.correctCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-400">
                        {entry.incorrectCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-indigo-100">
                        {entry.accuracy}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-indigo-100">
                        {entry.matchesWon}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-amber-300">
                        {entry.score.toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
