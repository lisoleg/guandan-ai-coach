/** ai-pimc-cand.js —— fix153 PIMC 结果真值搜索的 A/B 候选
 * 用法：node test/arena.mjs --games 200 --jobs 4 --cand ./ai-pimc-cand.js
 * 环境变量：PIMC_SAMPLES（默认 16）、PIMC_WEIGHT（默认 60）、PIMC_MAXHANDS（默认 7）
 */
import { createAI as baseCreateAI } from './guandan-ai.js';

export function createAI(seat, level, skill = 'normal', opts = {}) {
  return baseCreateAI(seat, level, skill, {
    ...opts,
    pimcSamples: Number(process.env.PIMC_SAMPLES ?? 16),
    pimcWeight: Number(process.env.PIMC_WEIGHT ?? 60),
    pimcMaxHands: Number(process.env.PIMC_MAXHANDS ?? 7),
  });
}
export default { createAI };
