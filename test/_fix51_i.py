# -*- coding: utf-8 -*-
import io

p = 'coach/explain.js'
s = io.open(p, encoding='utf-8').read()

# 1. TIP_REF: oppMust/oppClose/bombNow 加 bomb-5-not-4 档
old = (
    "  oppMust: (f) => (f && f.n <= 3 ? 'endgame-123' : 'endgame-456'),\n"
    "  oppClose: (f) => (f && f.n <= 3 ? 'endgame-123' : 'endgame-456'),\n"
    "  bombNow: (f) => (f && f.n <= 3 ? 'endgame-123' : 'endgame-456'),"
)
new = (
    "  /* fix51-I：对手剩 4/5 张挂《炸五不炸四》——剩 5 张该炸就炸、剩 4 张别急炸 */\n"
    "  oppMust: (f) => (f && f.n <= 3 ? 'endgame-123' : (f.n === 4 || f.n === 5) ? 'bomb-5-not-4' : 'endgame-456'),\n"
    "  oppClose: (f) => (f && f.n <= 3 ? 'endgame-123' : (f.n === 4 || f.n === 5) ? 'bomb-5-not-4' : 'endgame-456'),\n"
    "  bombNow: (f) => (f && f.n <= 3 ? 'endgame-123' : (f.n === 4 || f.n === 5) ? 'bomb-5-not-4' : 'endgame-456'),"
)
assert s.count(old) == 1, 'oppMust block'
s = s.replace(old, new)

# 2. leadSmallRisk 加 9/10 档
old = (
    "    if (n === 5 || n === 6) return 'endgame-5double-6triple';\n"
    "    return 'endgame-456';\n"
    "  },"
)
new = (
    "    if (n === 5 || n === 6) return 'endgame-5double-6triple';\n"
    "    /* fix51-I：对手剩 9/10 张挂《九张出一，十张出双》——领出选型正是这条 */\n"
    "    if (n === 9 || n === 10) return 'endgame-9-10';\n"
    "    return 'endgame-456';\n"
    "  },"
)
assert s.count(old) == 1, 'leadSmallRisk block'
s = s.replace(old, new)

# 3. 新映射
old = "  cantHoldPair: 'count-outside',\n};"
new = (
    "  cantHoldPair: 'count-outside',\n"
    "  /* fix51-I：技巧页 12 条从未被引用的技巧全部接上 */\n"
    "  thirdSeat: 'top-upper-block-lower',   // 卡上家：顶不动先过\n"
    "  probe: 'strong-play-weak',            // 探路＝探虚实定节奏\n"
    "  bombFakeSplit: 'break-bomb-weak',     // 拆炸弹凑牌型＝弱牌防守兜底\n"
    "  leadSmallest: 'double-tribute-single',// 首攻出单张\n"
    "  bombCounter: (f, tr) => (tr && tr.lastT === 'straight' ? 'order-gun-first' : 'bomb-small-early-big-late'),\n"
    "  pairBreakRisky: (f) => (f && f.rank >= 13 ? 'break-ak-defense' : 'break-for-effect'),\n"
    "  softSplit: (f) => (f && f.wildAssist ? 'bomb-wild-heart' : 'break-never-three'),\n"
    "};"
)
assert s.count(old) == 1, 'cantHoldPair anchor'
s = s.replace(old, new)

# 4. sent 文案去手写口诀（对手剩≤3张却写"四不炸五要管六必治"是错的口诀）
old = "      return `" + "${seatCn(f.seat)} 只剩 ${f.n} 张（口诀" + '"四不炸，五要管，六必治"' + "），一手就能走完——这手必须顶住，放过去就等于送他走`;"
new = "      return `" + "${seatCn(f.seat)} 只剩 ${f.n} 张，一手就能走完——这手必须顶住，放过去就等于送他走`;"
assert s.count(old) == 1, 'oppMust text'
s = s.replace(old, new)

old = "      return `" + "${seatCn(f.seat)} 只剩 ${f.n} 张（口诀" + '"四不炸，五要管，六必治"' + "），这时候开炸是救命的，不开就没了`;"
new = "      return `" + "${seatCn(f.seat)} 只剩 ${f.n} 张，一手就能走完——这时候开炸是救命的，不开就没了`;"
assert s.count(old) == 1, 'bombNow text'
s = s.replace(old, new)

old = "      return '炸弹这手先不开（口诀" + '"四不炸，五要管，六必治"' + "）：现在开只是换一次牌权，收不回来。但这不是铁律——对手快走完或要抢关键牌权时，该开就开';"
new = "      return '炸弹这手先不开：现在开只是换一次牌权，收不回来。但这不是铁律——对手剩 5 张以内快走完、或你要抢关键牌权时，该开就开';"
assert s.count(old) == 1, 'keepBomb text'
s = s.replace(old, new)

# 5. roleLine 双挂 power-formula
old = "    return cite(`按牌力和剩牌算，这局该你打主攻（牌力 ${tr.power ?? '—'} 分）：判断标准只有一个——能不能让你自己更快走完，喂对家排第二位。`, 'role-lead-or-support', cited);"
new = "    return cite(cite(`按牌力和剩牌算，这局该你打主攻（牌力 ${tr.power ?? '—'} 分）：判断标准只有一个——能不能让你自己更快走完，喂对家排第二位。`, 'role-lead-or-support', cited), 'power-formula', cited);"
assert s.count(old) == 1, 'role lead'
s = s.replace(old, new)

# 6. altSingle 双挂 order-joker-rack
old = "      lines.push(cite(`单${rn(altS.rank)}其实也能走——领出去就算被压，下一手大王把牌权收回来，有打有收；我先出${name}是先把现成的一整组清掉，${cmp}。`, 'play-and-recapture', cited));"
new = "      lines.push(cite(cite(`单${rn(altS.rank)}其实也能走——领出去就算被压，下一手大王把牌权收回来，有打有收；我先出${name}是先把现成的一整组清掉，${cmp}。`, 'play-and-recapture', cited), 'order-joker-rack', cited));"
assert s.count(old) == 1, 'altSingle line'
s = s.replace(old, new)

# 7. guessText 挂 count-four-things
old = "  const guess = tr.guessText ? `。猜牌：${tr.guessText}` : '';"
new = "  const guess = tr.guessText ? cite(`。猜牌：${tr.guessText}`, 'count-four-things', cited) : '';"
assert s.count(old) == 1, 'guess line'
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('explain.js ok, all 9 edits applied')
