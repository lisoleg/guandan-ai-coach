/** ai-search-cand.js —— 3 步前瞻接入主决策的 A/B 候选（Phase 2 第二步）
 * 用法：node test/arena.mjs --games 1000 --jobs 4 --cand ./ai-search-cand.js
 * 增益系数可用环境变量 VALUE_LA_GAIN 调整（默认 1）。
 */
import { createAI as baseCreateAI } from './guandan-ai.js';

const GAIN = Number(process.env.VALUE_LA_GAIN ?? 1);
export function createAI(seat, level, skill = 'normal', opts = {}) {
  return baseCreateAI(seat, level, skill, { ...opts, lookaheadGain: GAIN });
}
export default { createAI };
