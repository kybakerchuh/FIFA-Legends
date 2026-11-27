import { MatchSummary, TeamDef } from '../types/game';

export function simulateMatchResult(
  homeRating: number,
  awayTeam: TeamDef,
  isHome: boolean,
  ostCorrectInDuel: number,
  ostIncorrectInDuel: number
): MatchSummary {
  const homeAdvantage = isHome ? 3 : -2;
  const ostBonus = (ostCorrectInDuel - ostIncorrectInDuel * 0.5) * 4.5;
  const effectiveHome = homeRating + homeAdvantage + ostBonus + (Math.random() * 10 - 5);
  const effectiveAway = awayTeam.rating + awayTeam.form * 2 + (Math.random() * 10 - 5);

  const diff = effectiveHome - effectiveAway;
  let homeGoals = Math.max(0, Math.round(1.3 + diff / 14 + Math.random() * 1.4));
  let awayGoals = Math.max(0, Math.round(1.1 - diff / 16 + Math.random() * 1.4));

  if (ostCorrectInDuel === 3 && homeGoals <= awayGoals) {
    homeGoals = awayGoals + 1;
  }

  const homePossessionPct = Math.max(35, Math.min(68, Math.round(50 + diff * 0.9)));
  const homeShots = Math.max(homeGoals + 2, Math.round(4 + homePossessionPct / 10));
  const awayShots = Math.max(awayGoals + 1, Math.round(3 + (100 - homePossessionPct) / 10));

  const won = homeGoals > awayGoals;
  const draw = homeGoals === awayGoals;
  const coinsEarned = (won ? 80 : draw ? 45 : 25) + ostCorrectInDuel * 20 + homeGoals * 10;

  return {
    homeGoals,
    awayGoals,
    homeShots,
    awayShots,
    homePossessionPct,
    ostCorrect: ostCorrectInDuel,
    ostIncorrect: ostIncorrectInDuel,
    coinsEarned,
    won,
    draw,
    simulated: true,
  };
}
