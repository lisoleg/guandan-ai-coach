/**
 * coach/partner-voice.js —— 搭档"说话" + 不打断的气泡提示
 * ---------------------------------------------------------------
 * 三条铁律：
 * ① 只说实话：每条都必须对应真实发生的对局事件，不编。
 * ② 只说短句：超过 12 个字没人看。
 * ③ 坏消息给台阶："我来吧" 而不是 "你抢我牌"。
 */

const LINES = {
  feed_ok:     ['谢了', '这牌接得舒服', '嗯，正合适', '给我就对了'],
  steal_power: ['我来吧', '哎？', '这手我自己来', '……'],
  almost_done: ['我快走完了', '再给我一手', '我剩两张了'],
  weak_hand:   ['这把有点散，你带一下', '牌不太顺，你先', '我跟着你'],
  strong_hand: ['我这把能打', '交给我'],
  bomb_used:   ['炸了', '不等了'],
  pass:        ['过', '你出', '我跟不上'],
  win:         ['赢了，舒服', '这局顺', '打得痛快'],
  lose:        ['没事，再来', '差一点', '下把'],
};

const MOOD = {
  feed_ok: '😊', steal_power: '😐', almost_done: '😃', weak_hand: '😅',
  strong_hand: '😎', bomb_used: '😮', win: '🤝', lose: '🙂',
};

export const mood = (k) => MOOD[k] ?? '🙂';

export function say(key, rng = Math.random) {
  const l = LINES[key];
  if (!l) return null;
  return l[Math.floor(rng() * l.length) % l.length];
}

/**
 * 从对局事件推一句话。返回 null = 什么都不说（大部分时候应该返回 null）
 * @param ev { type:'i_fed_partner'|'i_stole_power'|'partner_played_bomb'|'partner_won'|'round_over' }
 * @param mem { partnerLeft }
 */
export function react(ev, mem = {}) {
  if (ev.type === 'i_fed_partner')  return { key: 'feed_ok', text: say('feed_ok') };
  if (ev.type === 'i_stole_power')  return { key: 'steal_power', text: say('steal_power') };
  if (ev.type === 'partner_played_bomb') return { key: 'bomb_used', text: say('bomb_used') };
  if (ev.type === 'partner_almost') return { key: 'almost_done', text: say('almost_done') };
  if (ev.type === 'round_won')      return { key: 'win', text: say('win') };
  if (ev.type === 'round_lost')     return { key: 'lose', text: say('lose') };
  if (ev.type === 'partner_weak')   return { key: 'weak_hand', text: say('weak_hand') };
  return null;
}

/* ─────────── 气泡提示：右下角、3 秒消失、每局限 3 条 ─────────── */
let used = 0;
export function resetTips() { used = 0; }

/**
 * @param text 一句话
 * @param tone 'info'|'go'|'warn'|'team'
 */
export function showTip(text, tone = 'info', ms = 3200) {
  if (used >= 3) return false;
  used++;
  const el = document.getElementById('tip-bubble');
  if (!el) return false;
  el.textContent = text;
  el.className = `tip show ${tone}`;
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), ms);
  return true;
}

export function tipCount() { return used; }
