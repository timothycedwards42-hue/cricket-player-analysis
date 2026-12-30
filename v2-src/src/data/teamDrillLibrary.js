export const TTP_CATEGORY_META = {
  batting: { label: 'Batting', cls: 'pill-batting' },
  bowling: { label: 'Bowling', cls: 'pill-bowling' },
  fielding: { label: 'Fielding', cls: 'pill-accent' },
  fitness: { label: 'Fitness & Warm-Up', cls: 'pill' },
  match: { label: 'Match Sim', cls: 'pill-accent' },
  transition: { label: 'Pad-Up / Drinks', cls: 'pill-kit-transition' },
  reflection: { label: 'Reflection', cls: 'pill' }
};

export const TTP_KIT_META = {
  none: { label: 'No Kit', cls: 'pill-kit-none', next: 'bat_gloves' },
  bat_gloves: { label: 'Bat / Gloves', cls: 'pill-kit-light', next: 'full_kit' },
  full_kit: { label: 'Full Kit', cls: 'pill-kit-full', next: 'none' }
};

export const PAD_UP_TRANSITION_TEMPLATE = {
  title: 'Drinks & Staggered Pad-Up Transition',
  category: 'transition',
  kit: 'none',
  durationMin: 5,
  players: 'Full squad (Pair 1 pads up)',
  equipment: 'Drinks, batting kits ready behind nets/boundary',
  setup: 'Quick water break while Pair 1 (first 2–4 batters) straps on pads, box, gloves & helmet. Remaining players set up cones/stumps for the next block so zero time is lost. Pair 2 pads up on the sideline once Pair 1 starts batting.',
  cues: 'Pair 1 padded in 3m · Pair 2 on-deck · Everyone else sets up next station'
};

export function inferDrillKitLevel(drill) {
  if (!drill || typeof drill !== 'object') return 'none';
  const explicit = String(drill.kit || '').trim().toLowerCase();
  if (explicit === 'none' || explicit === 'bat_gloves' || explicit === 'full_kit') {
    return explicit;
  }
  const cat = String(drill.category || '').trim().toLowerCase();
  const hay = `${drill.id || ''} ${drill.title || ''} ${drill.equipment || ''} ${drill.setup || ''}`.toLowerCase();
  const levels = Array.isArray(drill.levels) ? drill.levels : [];
  const juniorOnly = levels.length === 1 && levels[0] === 'junior';

  if (cat === 'transition' || cat === 'reflection' || cat === 'bowling') return 'none';
  if (cat === 'fitness') {
    return /carrying\s+bats|running\s+between|slide\s+the\s+bat/.test(hay) ? 'bat_gloves' : 'none';
  }
  if (cat === 'fielding') {
    return /standing[\s-]*up|mandatory\s+helmet|wk_glove_go/.test(hay) ? 'full_kit' : 'none';
  }
  if (cat === 'match') {
    if (juniorOnly || /diamond\s+cricket|12[\s-]*ball\s+rotation|stage\s*1\s+modified|continuous\s+cricket|incrediball/.test(hay)) {
      return 'bat_gloves';
    }
    return 'full_kit';
  }
  if (cat === 'batting') {
    if (/\bfull\s+kit\b|\bhelmet\b|\bleather\b|3[\s-]*strikes|leave\s+channel|backfoot_pull_cut|spin_footwork|sweep_progression|power_range|side[\s-]*arm\s+throwdown/.test(hay)) {
      return 'full_kit';
    }
    if (juniorOnly || /\bbobble\b|batting\s+tee|drop[\s-]*feed|two[\s-]*bounce|cone[\s-]*tap|incrediball|tennis/.test(hay)) {
      return 'bat_gloves';
    }
    return 'full_kit';
  }
  return 'none';
}

export function analyzeSessionKitFlow(modules) {
  const mods = Array.isArray(modules) ? modules : [];
  let activeMin = 0;
  let transitionMin = 0;
  let fullKitRunCount = 0;
  let inFullKitRun = false;
  let unbufferedPadUpMin = 0;
  const padUpPromptIndices = new Set();

  const isTransitionMod = (m) => {
    const cat = String(m?.category || '').toLowerCase();
    return cat === 'transition' || /pad[\s-]*up|gear\s+change|kit\s+change|drinks\s*(&|and)\s*pad/i.test(String(m?.title || ''));
  };

  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    const dur = Math.max(1, Number(m?.durationMin) || 0);
    const isTrans = isTransitionMod(m);
    const kit = inferDrillKitLevel(m);
    if (isTrans) {
      transitionMin += dur;
    } else {
      activeMin += dur;
    }

    if (kit === 'full_kit') {
      if (!inFullKitRun) {
        fullKitRunCount += 1;
        inFullKitRun = true;
        if (i > 0) {
          const prev = mods[i - 1];
          if (!isTransitionMod(prev)) {
            unbufferedPadUpMin += 5;
            padUpPromptIndices.add(i - 1);
          }
        }
      }
    } else if (!isTrans) {
      inFullKitRun = false;
    }
  }

  const pingPonging = fullKitRunCount >= 2;
  const effectiveTotalMin = activeMin + transitionMin + unbufferedPadUpMin;
  return {
    activeMin,
    transitionMin,
    unbufferedPadUpMin,
    effectiveTotalMin,
    fullKitRunCount,
    pingPonging,
    padUpPromptIndices
  };
}

export const TTP_VENUE_LABELS = {
  nets: 'Nets',
  centre_wicket: 'Centre Wicket',
  oval: 'Just Oval'
};

export const TTP_LEVEL_LABELS = {
  junior: 'Junior · Stage 1 (U9–U11)',
  youth: 'Youth · Stage 2–3 (U12–U15)',
  senior: 'Senior / Grade (U16+)'
};

export const TTP_LEVEL_STAGE_RULES = {
  junior: 'Cricket Australia Stage 1 (U9–U11): 14–16m pitch, soft/incrediball (max 110g), NO fielders within 15m of batter (NO slips, NO gully, NO close-in cordon), NO hard-ball standing-up keeping or side-arm rib-height throwdowns. Pace bowling cap: max 2 overs per spell, 4 overs per day. Prioritise zero-queue small stations, rotating wicketkeepers standing back, and game-based fun.',
  youth: 'Cricket Australia Stage 2–3 (U12–U15): 18m pitch & 142g ball (U12–U13) to 20.12m pitch & 156g ball (U14–U15). Helmets mandatory for batting and standing-up keeping. Slips & gully permitted (no other fielder within 10m in Stage 2). Pace bowling caps: U13 max 4 overs/spell (8/day), U15 max 5 overs/spell (12/day) with 20m recovery between spells.',
  senior: 'Senior / Grade (U16+): Full 20.12m pitch, 156g leather ball, full tactical fielding & match laws. Respect CA youth-to-senior pace ramp caps (U17 max 5–6 overs/spell, U19 max 6–7 overs/spell).'
};

export function formatDrillAgeBadge(levels) {
  const set = new Set(Array.isArray(levels) ? levels : []);
  const j = set.has('junior');
  const y = set.has('youth');
  const s = set.has('senior');
  if (j && y && s) return 'All Ages';
  if (j && y) return 'U9–U15';
  if (y && s) return 'U12+';
  if (j) return 'U9–U11';
  if (y) return 'U12–U15';
  if (s) return 'U16+';
  return 'All Ages';
}

export const TTP_PHASE_GUIDES = {
  pre_season: {
    label: 'Pre-Season (Base, Technique & Fundamentals)',
    mix: '15m Dynamic Warm-Up & Fitness · 35m Technical Skill Stations · 30m Fielding Fundamentals · 30m Game-Sense / Modified Games · 10m Culture & Goals',
    guidance: 'Build physical movement base, clean batting/bowling technical grooves, high catching/fielding volume, and energetic team culture.'
  },
  in_season: {
    label: 'In-Season (Sharpening & Tactical Execution)',
    mix: '10m Warm-Up · 30m Targeted Skill Reps · 20m Fielding Under Pressure · 25m Match Scenarios · 5m Debrief',
    guidance: 'Sharpen match habits, target weekly recurring themes from games/videos, and keep bowling workloads balanced for junior players.'
  },
  finals: {
    label: 'Finals / Big Match Prep',
    mix: '10m High-Energy Warm-Up · 20m Confidence Grooving · 20m Pressure Catching & Run-Outs · 30m Scenario Super-Overs · 10m Role Clarity Huddle',
    guidance: 'Keep intensity crisp and upbeat, avoid overloading technical changes, and build clutch clarity around roles and fields.'
  },
  trial_prep: {
    label: 'Trial / Rep Selection Prep',
    mix: '10m Movement Prep · 25m High-Tempo Net Battles · 20m Direct-Hit & Reaction Fielding · 25m Centre-Wicket Scenarios · 10m Self-Reflection',
    guidance: 'Simulate match decision-making under fatigue, reward disciplined leaving/target hitting, and highlight loud team communication.'
  }
};

export const COACH_TRAINING_LIBRARY = [
  // =========================================================================
  // BATTING (12 drills — Junior Stage 1 foundations through Youth/Rep craft)
  // =========================================================================
  {
    id: 'lib_bat_bobble_timing',
    title: 'Bobble-Feed Contact & Still Head',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['junior'],
    durationMin: 10,
    players: 'Pairs or 3s (6–16 players)',
    equipment: 'Tennis or incrediballs, bats, 2 target cones per station',
    setup: 'Feeder rolls a gently bouncing "bobble feed" along the grass or turf from 6–8m so it arrives below knee height. Batter watches the ball closely, steps smoothly to the line, and taps or drives along the ground through two target cones. Swap roles every 8 balls so nobody queues.',
    cues: 'Still head & eyes level · Meet the ball under your nose · Soft hands through the V',
    source: 'CA Stage 1'
  },
  {
    id: 'lib_bat_cone_tap_footwork',
    title: 'Cone-Tap & Line-and-Go Footwork Base',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth'],
    durationMin: 12,
    players: 'Pairs or 3s (4–12 players)',
    equipment: '3 flat cones per station, tennis/incrediballs, bats',
    setup: 'Place two cones 0.5m left and right of the batter stance and a target gate 8m ahead. Batter stays light on the balls of the feet, taps a side cone on coach call, resets balanced, and immediately steps into an underarm or drop-feed to drive through the gate.',
    cues: 'Light athletic base before release · Head leads the front foot · Hold balanced finish for 2 seconds',
    source: 'SGM / CA Junior'
  },
  {
    id: 'lib_bat_drop_feed_gates',
    title: 'Drop-Feed Straight Drive Gates',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: 'Pairs or 4–8',
    equipment: 'Cones, batting tees or drop-feed balls (incrediball U9–U11, leather U12+), bats',
    setup: 'Set two pairs of cone gates 6–8m straight down the ground (mid-off and mid-on). For U9–U11 use batting tees or waist-high drop-feeds; for U12–U15 progress to firm underarms or half-volleys. Batter steps to the pitch of the ball and drives cleanly along the ground through the gates.',
    cues: 'Head over front knee · High front elbow · Full bat face through the V · Hold finish pose for 2 seconds',
    source: 'CA Framework'
  },
  {
    id: 'lib_bat_two_bounce_wait',
    title: 'Two-Bounce Wait & Back-Foot Punch',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth'],
    durationMin: 12,
    players: 'Pairs or 3s (4–12 players)',
    equipment: 'Tennis or incrediballs, bats, 4 scoring cones',
    setup: 'Safe junior back-foot foundation: feeder underarms a two-bounce soft/tennis ball from 10–12m so it sits up cleanly at waist height outside off or on stumps. Batter waits patiently, transfers weight back and across, and punches firmly along the ground past the off-side or straight cones.',
    cues: 'Wait for the ball to come to you · Step back & across · Punch down with high hands so the ball stays on the grass',
    source: 'CA Stage 1–2'
  },
  {
    id: 'lib_bat_hit_call_run',
    title: 'Hit, Call & Slide the Bat (Gap Running)',
    category: 'batting',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '6–12 players (2 batters + fielders)',
    equipment: '2 bats, 2 sets of stumps (14–16m U9–U11; 18m U12–U13), batting tee or incrediballs, cones',
    setup: 'Two batters at opposite creases with fielders outside a 15m ring (U9–U11) or 10m ring (U12+). Striker hits off a tee or gentle underarm into a gap, immediately shouts "YES!", "NO!", or "WAIT!", and sprints a sharp single sliding the bat cleanly over the crease before the throw reaches the keeper. Rotate batters every 6 balls.',
    cues: 'Loud early call ("YES / NO / WAIT") · Back up smoothly as ball is hit · Slide the bat in front of you — never jump',
    source: 'CA Junior Formats'
  },
  {
    id: 'lib_bat_gap_zones',
    title: 'Target Zones (The Gap Game)',
    category: 'batting',
    venues: ['nets', 'centre_wicket', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 20,
    players: '4–12 players',
    equipment: 'Coloured cones, bats, balls (incrediball/tennis for U9–U11; leather for U12+)',
    setup: 'Place pairs of coloured target cones marking scoring gaps (cover, mid-wicket, square leg, backward point). Batters only score runs when hitting along the ground through the active colour gap. Rotate target colours every 6 balls to reward adaptable footwork and soft hands.',
    cues: 'Soft hands to manipulate gaps · Wait for the ball under your eyes · Play along the carpet before lifting',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_bat_channel_leave',
    title: 'Off-Stump Channel: Leave or Play Cones',
    category: 'batting',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '1 batter + bowlers or throwdowns (full kit + helmet)',
    equipment: '2 flat cones placed on 5th–6th stump good length, stumps, leather balls',
    setup: 'Place two flat cones marking the "leave channel" outside off-stump on a good length (18m for Stage 2, 20.12m for Stage 3+). Bowlers or throwdowns attack the corridor. Score +2 for disciplined leaves outside off, +2 for crisp drives on half-volleys or cuts on short width, and -2 for fishing at length balls outside off.',
    cues: 'Know exactly where your off-stump is · Watch the length out of the hand · Leave decisively with hands tucked inside the line',
    source: 'CA Youth Standard'
  },
  {
    id: 'lib_bat_backfoot_pull_cut',
    title: 'Back-Foot Cut & Pull Reaction Feeds',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: 'Pairs or small groups (helmet mandatory for leather/side-arm)',
    equipment: 'Side-arm/throwdowns or hard/incrediballs, helmet, pads, cones',
    setup: 'Stage 2–3+ only: feeder alternates short-outside-off (cut) and short-at-hip/rib (pull) from 14–16m using incrediballs or controlled side-arm throwdowns. Batter transfers weight back and across, rides the bounce with level eyes, and rolls wrists to hit firmly down into the turf.',
    cues: 'Back-and-across trigger · Keep eyes level & chest tall · Roll wrists over the ball to keep pulls and cuts along the ground',
    source: 'Academy Standard'
  },
  {
    id: 'lib_bat_spin_footwork',
    title: 'Spin Footwork & Strike Rotation Circuit',
    category: 'batting',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '2 batters + spinners/throwdowns',
    equipment: 'Cones on pitch marking forward-press & back-foot depth lines, leather balls',
    setup: 'Mark a "forward press" line 1.5m down the pitch and a "back-foot depth" line near the stumps. Against spinners or slow throwdowns, batters must commit early to either smother the pitch of the ball (drive/defend) or get deep in the crease (cut/whip for singles) with zero half-measures.',
    cues: 'Read length out of the hand · Stay low through the stride · Use soft hands into leg-side gaps to keep the scoreboard moving',
    source: 'CA Framework'
  },
  {
    id: 'lib_bat_sweep_progression',
    title: 'Sweep & Paddle Progression vs Spin',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: 'Pairs or net group (helmet & pads mandatory)',
    equipment: 'Cones marking square-leg & fine-leg scoring arcs, tennis/incrediballs then leather balls',
    setup: '3-step progression vs spin: (1) 6 stationary knee-drop sweeps off drop-feeds to groove head outside line and low bat path; (2) 6 slow underarms pitching on/outside leg; (3) live spin/overarm choosing between straight drive (full/straight) and sweep or paddle (wide of leg/outside off).',
    cues: 'Get front pad to the line of the ball · Keep head still & down · Hit down from high-to-low so the ball stays along the ground',
    source: 'ECB iCoachCricket'
  },
  {
    id: 'lib_bat_3_strikes_net',
    title: '3-Strikes Pressure Net Game',
    category: 'batting',
    venues: ['nets'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '1 batter + 3–5 bowlers',
    equipment: 'Net, stumps, match balls (full kit + helmet)',
    setup: 'Each batter starts with 3 lives (strikes) for an 18-ball stint. Getting out, playing an uncontrolled false shot, or playing 2 consecutive dots on hittable balls costs 1 strike. Playing a crisp controlled shot in the V or rotating strike earns a strike back (max 3).',
    cues: 'Value your wicket · Commit early to front or back foot · Reward disciplined leaving outside off',
    source: 'Academy Standard'
  },
  {
    id: 'lib_bat_power_range',
    title: 'Death-Overs Range Hitting & Options',
    category: 'batting',
    venues: ['centre_wicket', 'nets'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '2–6 batters + throwdowns/bowlers',
    equipment: 'Side-arm/balls, boundary cones, scoreboard',
    setup: 'Batters face 12-ball blocks simulating the final 3 overs. Award 4/6 points for cleanly hitting designated boundary zones, 2 points for hard-run gaps, and -3 for mishits caught inside the ring. Encourages clean shape over blind slogging.',
    cues: 'Stable wide base · Access both sides of the ground · Hold shape through contact rather than over-swinging',
    source: 'CA Framework'
  },

  // =========================================================================
  // BOWLING (11 drills — CA Junior Workload Compliant Pace & Spin)
  // =========================================================================
  {
    id: 'lib_bowl_windmill_hoop',
    title: 'Straight-Arm Windmill to a Target Hoop',
    category: 'bowling',
    venues: ['oval', 'nets'],
    levels: ['junior'],
    durationMin: 12,
    players: 'Pairs or 3s in parallel lanes (6–16 players)',
    equipment: 'Flat hoops or 4-cone target boxes, 1 stump per lane, soft/incrediballs',
    setup: 'Set up parallel 12–15m lanes (zero long queues). Start from a balanced 3-step walk-through ("star coil -> pull front arm down -> straight bowling arm brushes the ear") aiming to bounce the ball once inside the hoop on a good length. CA U11 cap: max 12 full deliveries (2 overs) per bowler per block.',
    cues: 'Tall star coil · Pull front elbow straight to hip · Brush your ear with a straight arm · Follow through toward the target',
    source: 'CA Stage 1'
  },
  {
    id: 'lib_bowl_accuracy_relay',
    title: 'Competitive Bowling Accuracy Relay (1–2 Over Cap)',
    category: 'bowling',
    venues: ['oval', 'nets'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '6–16 players (2–3 teams in parallel lanes)',
    equipment: 'Stumps, flat length cones, incrediballs (U9–U11) or 142g leather (U12–U13)',
    setup: 'Split squad into parallel relay teams bowling on a stage-scaled pitch (14–16m for U9–U11; 18m for U12–U13). Each bowler delivers 1 ball then jogs to retrieve/back up while the next teammate bowls. Score 1 pt for landing in the length zone, 3 pts for hitting the stumps. Respect CA U11 cap: max 12 balls (2 overs) per bowler.',
    cues: 'Lock eyes on the target cone before starting your run · Straight run-up · Smooth finish past the cone',
    source: 'Sportplan / CA Junior'
  },
  {
    id: 'lib_bowl_alignment_towel',
    title: 'Crease Alignment & Front-Arm Groove',
    category: 'bowling',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '2–10 bowlers (parallel lanes)',
    equipment: 'Cones forming a 1.2m run-up corridor, stumps or target cone, stage-appropriate balls',
    setup: 'Place two lines of cones leading into the crease to groove a straight, repeatable approach. Bowlers work at 60–75% effort (walk-through/half-pace counts as light technical prep for juniors) focusing purely on straight momentum, tall gather, and finishing balanced over the front leg.',
    cues: 'Run straight down the railway tracks · Tall gather at back-foot contact · Pull non-bowling elbow cleanly to hip',
    source: 'CA Framework'
  },
  {
    id: 'lib_bowl_pairs_oval',
    title: 'Oval Pairs Target Bowling (No Nets Needed)',
    category: 'bowling',
    venues: ['oval'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: 'Pairs across the oval (6–16 players)',
    equipment: '1 stump or tall cone per pair, flat length markers, incrediballs (U9–U11) or leather (U12+)',
    setup: 'Space pairs across the grass at stage pitch distance: 14–16m for U9–U11, 18m for U12–U13, 20m for U14–U15. Place a single stump at each end and a flat cone on a good length. Score 1 pt for hitting the length cone and 3 pts for hitting the stump. Cap U9–U11 pace bowlers at 2 overs (12 balls) per spell.',
    cues: 'Watch the target, not the ground · Smooth balanced follow-through · Track ball count for every fast bowler',
    source: 'CA Framework'
  },
  {
    id: 'lib_bowl_spin_rope_loop',
    title: 'Spin Over the Rope (Revs & Flight Basics)',
    category: 'bowling',
    venues: ['oval', 'nets'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '2–8 spinners (pairs or small lanes)',
    equipment: 'Rope/string between 2 tall cones (or raised stumps) 3–4m in front of target, target cones, balls',
    setup: 'Stretch a rope or place a visual target 3–4m in front of the landing zone above eye height on a scaled pitch (14–16m U9–U11; 18–20m U12+). Young finger and wrist spinners must toss the ball OVER the rope and still land inside the target box. Rewards ripping revolutions and brave flight over darting it flat.',
    cues: 'Give it air over the rope · Rip the fingers/wrist hard first, accuracy second · Finish with bowling shoulder pointing to target',
    source: 'CA Spin Pathway'
  },
  {
    id: 'lib_bowl_noball_line',
    title: 'Half-Pace Front-Foot No-Ball & Rhythm Check',
    category: 'bowling',
    venues: ['nets', 'oval'],
    levels: ['youth', 'senior'],
    durationMin: 12,
    players: '2–8 pace bowlers',
    equipment: 'Flat tape/chalk line behind popping crease, marker cone at run-up start, balls',
    setup: 'Measure each bowler run-up cleanly and place a flat tape strip 15cm behind the popping crease. Bowlers execute 6–8 smooth 70% rhythm deliveries focusing on landing the front heel cleanly behind the line with balanced alignment before stepping up to match pace. Cuts no-balls/free hits while protecting growing backs.',
    cues: 'Same smooth first 3 steps every ball · Eyes on target (never look down at the crease) · Drive tall through the line',
    source: 'ECB / CA Pace Lab'
  },
  {
    id: 'lib_bowl_corridor_target',
    title: 'Corridor of Uncertainty Target Bowling',
    category: 'bowling',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '2–6 bowlers',
    equipment: 'Target mat or 4 flat cones on good length outside off-stump, leather balls',
    setup: 'Stage 2–3+ full-intensity block: place a 1m x 0.6m target zone on a good length outside off-stump (4th–5th stump line). Bowlers bowl 2–3 over spells tracking CA Youth workload caps (U13 max 4 overs/spell, U15 max 5 overs/spell, 20 min recovery between spells). Score 2 pts for hitting the mat, 1 pt for top-of-off channel.',
    cues: 'Eyes locked on target through release · High front arm pulling down · Drive chest straight through toward target',
    source: 'CA Framework'
  },
  {
    id: 'lib_bowl_seam_swing_gate',
    title: 'Seam-Up Swing Gate (Outswing & Inswing)',
    category: 'bowling',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '2–6 pace bowlers',
    equipment: 'Two-tone or half-taped leather balls, 2 cones forming a 1.2m full-length gate, stumps',
    setup: 'Use a two-tone or taped ball so bowlers get instant visual feedback on seam stability. Place a 1.2m gate on a full-to-good length; bowlers aim to present a clean upright seam pointing toward 1st–2nd slip (outswing) or fine leg (inswing) and pitch the ball full enough to swing past the gate.',
    cues: 'Loose wrist behind the ball · Keep fingers straight down the seam · Pitch it full enough to give the ball time to swing',
    source: 'ECB Fast Bowling'
  },
  {
    id: 'lib_bowl_spin_flight_drift',
    title: 'Spin Flight, Drift & Turn Gate Drill',
    category: 'bowling',
    venues: ['nets', 'oval'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '2–6 spinners',
    equipment: 'Stump or cone 3m in front of target to encourage loop, 2 cones forming turn gate outside off/leg',
    setup: 'Place a raised visual cue encouraging spinners to toss the ball above the batter eye-line, drift it in the air, and pitch on a tight target spot so spin carries the ball through a narrow gate representing the outside or inside edge. Alternate stock ball with a subtly slower/quicker delivery.',
    cues: 'Spin the ball hard first, accuracy second · Pivot strongly on front foot · Vary pace without dropping your arm speed',
    source: 'CA Framework'
  },
  {
    id: 'lib_bowl_3ball_variation',
    title: 'Three-Ball Pressure Over (Variations)',
    category: 'bowling',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '2–5 bowlers',
    equipment: 'Cones for good length & yorker zones, stumps, leather balls',
    setup: 'Before each 3-ball mini-over, bowler calls their sequence aloud (e.g. Pace: Stock good length -> Yorker -> Slower ball; Spin: Stock ball -> Quicker arm ball -> Flighted wider ball). Execute all 3 from the identical run-up and arm speed.',
    cues: 'Same run-up rhythm & arm speed · Commit 100% to each variation · Reset breath between deliveries',
    source: 'Academy Standard'
  },
  {
    id: 'lib_bowl_yorker_death',
    title: 'Death Bowling Yorker & Wide-Line Challenge',
    category: 'bowling',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '2–6 bowlers',
    equipment: 'Single stump or target cones at popping crease & wide tramline, leather balls',
    setup: 'Mark two targets: base of off/middle stump (yorker) and wide outside off-stump tramline. Bowler executes 6-ball death overs alternating targets on the coach call just before the run-up starts. Track CA youth overs limits.',
    cues: 'Focus on the base of the stumps · Keep head upright at release · Follow through hard past the crease',
    source: 'ECB Game-Sense'
  },

  // =========================================================================
  // FIELDING & WICKETKEEPING (12 drills — Strict Stage 1 vs Stage 2+ Safety)
  // =========================================================================
  {
    id: 'lib_fld_catching_ladder',
    title: 'Soft-Hands Catching Ladder (2m -> 5m -> 10m)',
    category: 'fielding',
    venues: ['oval', 'nets'],
    levels: ['junior', 'youth'],
    durationMin: 12,
    players: 'Pairs (full squad, zero queues)',
    equipment: '1 tennis or incrediball per pair (leather optional for U12+)',
    setup: 'Safe Stage 1 catching foundation (no slips or close-in bat edges): pairs face each other 2m apart. Every 2 consecutive clean catches, both players take 1 big step back; any drop moves 1 step closer. Progress from underarm loops to firm flat throws, testing how far apart each pair can reach in 3 minutes.',
    cues: 'Watch the ball all the way into your hands · Soft cupped fingers giving back toward body · Thumbs together above waist, pinkies together below',
    source: 'Sportplan / CA Stage 1'
  },
  {
    id: 'lib_fld_pentagon_gather',
    title: '5-Cone Pentagon Gather & Throw',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '5–15 players (groups of 5)',
    equipment: '5 cones in a 10–12m pentagon, 1–2 incrediballs or leather balls',
    setup: 'Zero-queue continuous fielding star: players line up behind 5 cones in a pentagon. Player 1 rolls a firm ground ball to the opposite cone (skipping 1 cone), then sprints to the back of that cone. Receiver attacks on the move, gathers cleanly, and fires to the next star point. Add a 2nd ball once rhythm flows.',
    cues: 'Call the receiver name early · Attack the ball on the move · Balanced side-on throw to chest height',
    source: 'ECB Dynamos / Sportplan'
  },
  {
    id: 'lib_fld_pickup_stumps',
    title: 'Pick-Up & Hit the Stumps (2m / 5m / 10m)',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '6–14 players (2 parallel lanes)',
    equipment: '2 sets of stumps (or single target stump per lane), 6 cones, incrediballs or leather balls',
    setup: 'Mark 3 progressive throwing gates at 2m (quick underarm flick), 5m (underarm throw), and 10m (balanced overarm throw). Coach rolls a ball into the lane; fielder sprints forward, gathers cleanly, and aims to knock over the stump from inside the active gate. Score team points across 3-minute rounds.',
    cues: 'Stay low through the pick-up · Eyes locked on the base of the stump · Use underarm close in, crow-hop overarm from 10m+',
    source: 'CA Junior Formats'
  },
  {
    id: 'lib_fld_long_barrier',
    title: 'Attack, Long Barrier & Overarm Throw',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: 'Pairs or 3s (6–14 players)',
    equipment: 'Cones, 1 ball per pair (incrediball U9–U11, leather U12+), target stumps',
    setup: 'Feeder rolls firm ground balls from 10–14m. Fielder sprints forward to attack the ball, drops back knee smoothly into a solid long barrier (knee touching heel with zero gap), gathers cleanly with two hands, and fires an overarm throw back to the feeder chest.',
    cues: 'Attack the ball — do not wait · Head over the ball · Point front shoulder at target on the throw',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fld_4corner_divots',
    title: 'Four-Corner High-Tempo Fielding (Divots)',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '8–16 players',
    equipment: '4 cones (10–12m square U9–U11; 15m square U12+), 2–3 incrediballs or match balls',
    setup: 'Split players evenly at 4 corners of a square. Start with 2 balls rolled or thrown diagonally around the square; after releasing, players sprint to the back of the next line. Progress from ground balls to flat chest throws and high catches. Use soft/incrediballs for U9–U11.',
    cues: 'Call early & loud · Attack the ball on the move · Soft hands & fast transfer to throwing hand',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fld_high_catching',
    title: 'Skier High Catches & Calling Under Pressure',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '6–14 players',
    equipment: 'Tennis/incrediballs thrown by hand (U9–U11) or bat/fungo + match balls (U12+)',
    setup: 'Send high swirling catches into the outfield with two fielders reading the flight. Fielders must communicate loudly ("MINE!" / "YOURS!"), get under the ball early with balanced feet, and cushion the catch into the chest. For U9–U11, start with hand-thrown tennis/incrediball skiers before adding a second calling partner.',
    cues: 'Loud early call · Get settled under the ball before it drops · Watch the ball all the way into soft fingers',
    source: 'CA Framework'
  },
  {
    id: 'lib_fld_wk_junior_basics',
    title: 'Rotating Keeper: Soft-Hands & Standing-Back Basics',
    category: 'fielding',
    venues: ['oval', 'nets'],
    levels: ['junior', 'youth'],
    durationMin: 12,
    players: 'Pairs or 4s (CA recommends every Stage 1 player tries keeping)',
    equipment: 'Junior keeping gloves (optional bare soft-hands with tennis ball), tennis/incrediballs, 2 cones',
    setup: 'Safe Stage 1–2 wicketkeeping circuit (standing back only — no hard-ball bat deflections): feeder bowls or underarms a soft/incrediball from 8–10m (or bounces off a wall). Keeper starts in a balanced low squat, steps laterally outside off/leg so head is behind the ball, rises smoothly with the bounce, and catches cleanly with soft cupped hands.',
    cues: 'Stay low until the ball bounces, then rise with it · Head behind the line of the ball · Soft hands — absorb the ball cleanly',
    source: 'CA Stage 1 / PS Cricket'
  },
  {
    id: 'lib_fld_slip_reflex',
    title: 'Slip Cordon & Gully Reaction Catching (Stage 2+)',
    category: 'fielding',
    venues: ['oval', 'nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '4–10 players',
    equipment: 'Slip cradle / katchet ramp or coach with bat, incrediballs or leather match balls',
    setup: 'Stage 2–3+ only (Stage 1 U9–U11 has no slips and a 15m exclusion zone): set up a 3–4 player slip & gully cordon 4–6m from a slip cradle or coach deflecting edges. Rapid-fire catches with players rotating positions every 6 catches so everyone experiences 1st slip, 2nd slip, and gully angles.',
    cues: 'Low balanced crouch on balls of feet · Relaxed fingers pointing down · Head still — move hands to the ball',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fld_wk_glove_go',
    title: 'Wicketkeeping Standing-Up Stumpings & Edge Deflections',
    category: 'fielding',
    venues: ['nets', 'oval', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '1–4 keepers + 1 feeder (helmet mandatory when standing up)',
    equipment: 'Keeping gloves, helmet, pads, cones/mini-hurdle, leather balls, bat/ramp',
    setup: 'Stage 2–3+ specialist keeping block: keeper performs a quick lateral step over a flat cone, sets into a balanced crouch, and collects deliveries or bat deflections down leg-side and outside off. Include standing-up stumping reps against spin with mandatory helmet.',
    cues: 'Rise with the bounce of the ball · Stay side-on moving laterally · Soft hands taking the ball cleanly to the stumps',
    source: 'Academy Standard'
  },
  {
    id: 'lib_fld_dive_progression',
    title: 'Safe Grass Dive Catching & Roll Progression',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: 'Pairs or 4s on soft grass',
    equipment: 'Soft/incrediballs (start) progressing to leather balls, cones',
    setup: '3-stage progression on lush grass to teach safe diving without bruised wrists/elbows: (1) Kneeling side-catch falling smoothly onto hip/shoulder; (2) Low crouch-step dive to left and right catching softly with both hands; (3) Jog-in reaction dive to coach underarm toss.',
    cues: 'Stay low so you dive across the grass, not down into it · Catch first, then roll smoothly onto shoulder · Keep eyes glued to the seam',
    source: 'ECB / CA Fielding'
  },
  {
    id: 'lib_fld_runout_pressure',
    title: 'Spin, Attack & Direct-Hit Run-Out Circuit',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '6–12 players',
    equipment: '1 set of stumps, cones, 6–8 leather balls',
    setup: 'Fielder starts facing away from the stumps 12m out. On coach shout ("YES!"), fielder spins, attacks a rolling ball with a clean one-handed pick-up, and fires a flat throw at the single stump — alternating underarm (close) and side-arm/overarm (mid-range).',
    cues: 'Stay low through the pick-up · Eyes on the base of the stump · Keep throwing momentum moving toward target',
    source: 'CA Framework'
  },
  {
    id: 'lib_fld_3station_relay',
    title: 'Deep Boundary Relay & Rope Catch (2026 Law)',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '8–14 players',
    equipment: 'Stumps, boundary rope/cones, 6 balls',
    setup: 'Station 1: Deep fielder chases a driven ball to the rope and fires flat to Station 2 (relay fielder 25m in), who turns side-on and hits Station 3 (keeper over the stumps). Finish with 5 minutes of boundary-rope relay catches applying 2026 MCC Law 19.5.2 (if momentum takes you over the rope, toss cleanly back to a teammate inside the field — no airborne bunny-hopping outside the boundary).',
    cues: 'Relay fielder gets side-on early calling "HERE!" · Flat hard throws on the bounce if long · Know where the rope is before jumping',
    source: 'Academy / MCC 2026'
  },

  // =========================================================================
  // FITNESS & WARM-UP (7 drills — Stage-Scaled Distances & Playful Games)
  // =========================================================================
  {
    id: 'lib_fit_dynamic_pulse',
    title: 'Cricket Dynamic Warm-Up & Shoulder Prep',
    category: 'fitness',
    venues: ['oval', 'centre_wicket', 'nets'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 10,
    players: 'Full squad',
    equipment: '4 cones marking a 15–20m lane',
    setup: 'Progressive shuttles (15m U9–U11; 20m U12+): light jog, high knees, heel flicks, side shuffles, carioca cross-steps, walking lunges with torso twist, leg swings, shoulder circles, and 3 progressive build-up strides (60% -> 80% -> 90%).',
    cues: 'No cold sprinting or hard throwing · Quality posture & ankle mobility · Finish with shoulder & thoracic activation',
    source: 'CA Framework'
  },
  {
    id: 'lib_fit_multiball_circle',
    title: 'Multi-Ball Ignition Circle (Warm-Up Game)',
    category: 'fitness',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 10,
    players: '6–16 players',
    equipment: '3–5 tennis balls or incrediballs',
    setup: 'Squad forms an 8–10m circle. Start with 1 ball passed across the circle with loud name calls, then add balls up to 4–5 at once. Progression: call "SWITCH" to reverse direction, or add a quick drop-to-knee/squat between catches.',
    cues: 'Eye contact + call the receiver name · Stay light on balls of feet · High energy & communication',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fit_catch_volleyball',
    title: 'Catch Volleyball (Agility & Soft-Hands Warm-Up)',
    category: 'fitness',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 12,
    players: '8–16 players (2 equal teams)',
    equipment: 'Cones marking a 12m x 12m court split by a centre line, 2–3 soft/tennis balls',
    setup: 'Split squad into two teams facing across a centre "net" line. Throw 2–3 soft balls simultaneously into open grass in the opponent court; defenders must call loudly, sprint, catch on the full (before bounce), and return within 2 seconds. Score 1 pt whenever a ball hits the grass.',
    cues: 'Loud early calling ("MINE!") · Stay on the balls of your feet · Move to the space before the ball drops',
    source: 'Sportplan / ECB Junior'
  },
  {
    id: 'lib_fit_run_between_wickets',
    title: 'Running Between the Wickets & Turning Technique',
    category: 'fitness',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: 'Pairs (full squad in waves)',
    equipment: 'Bats, 2 sets of crease cones scaled by stage (14–16m U9–U11; 18m U12–U13; 20m U14+), stopwatch',
    setup: 'Set crease cones to match pitch length (14–16m Stage 1, 18m Stage 2, 20m Stage 3+). Pairs run sharp singles, twos, and threes carrying bats. Practice sliding the bat cleanly over the crease on the turn, turning facing the ball, and calling crisp "YES / NO / WAIT". Time 2s and 3s for friendly competition.',
    cues: 'First 3 steps explosive · Slide bat in front of you — do not jump · Turn facing the fielder so you see the throw',
    source: 'CA Junior Formats'
  },
  {
    id: 'lib_fit_agility_gates',
    title: 'Explosive First-Step Agility & Reaction Gates',
    category: 'fitness',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '4–16 players',
    equipment: 'Coloured cones (4 colours) forming 5m & 10m gates',
    setup: 'Player starts in athletic fielding ready-position in the center. Coach calls a colour (or drops a ball); player explodes through that gate, decelerates low, and bursts back to center. Run 6–8 reps with 20–30s recovery so every rep stays sharp.',
    cues: 'Stay low on the first step · Drive arms hard · Decelerate with bent knees, not locked legs',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fit_hit_run_relay',
    title: 'Hit & Run Team Conditioning Relay',
    category: 'fitness',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '8–16 players (2 teams)',
    equipment: '2 bats, 4 cones, 1 incrediball/tennis ball, 1 set of stumps',
    setup: 'Team A hits or throws the ball into the outfield and sprints shuttle runs between two cones while Team B fields the ball and passes it through every player in a relay chain before hitting the stumps to stop the count. Swap innings after every batter has a turn.',
    cues: 'Fast communication under fatigue · Clean first-time pick-ups · Back up every throw',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fit_cooldown_debrief',
    title: 'Cool-Down Mobility & Team Debrief',
    category: 'fitness',
    venues: ['oval', 'centre_wicket', 'nets'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 10,
    players: 'Full squad',
    equipment: 'None',
    setup: '3-minute easy walk/jog around the circle followed by static stretching (hamstrings, hip flexors, calves, glutes, shoulders). Finish with a 5-minute player-led debrief: 1 win from tonight + 1 focus for Saturday.',
    cues: 'Ask open questions ("What worked well today?") · Reinforce 1 clear team theme for match day',
    source: 'CA Framework'
  },

  // =========================================================================
  // MATCH SIMULATION (11 drills — Junior Modified Games & Youth CLA Scenarios)
  // =========================================================================
  {
    id: 'lib_mat_diamond_cricket',
    title: 'Diamond Cricket (All-In Junior Oval Game)',
    category: 'match',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 20,
    players: '8–16 players (2 teams of 4–8)',
    equipment: '4 sets of stumps/cones in a 14–16m diamond, 4 bats, 1 incrediball/tennis ball',
    setup: 'Classic Australian Sports Commission game: set 4 stumps in a diamond with 1 bowler in the centre and 4 batters at the bases. Bowler bowls to any of the 4 batters; when hit anywhere 360 degrees, all 4 batters run counter-clockwise to the next base. Fielders try to catch or run out any base. Zero waiting and huge fun.',
    cues: 'Head up & call loudly around the diamond · Fielders back up every stump · Rotate bowler every 4–6 balls',
    source: 'ASC / CA Stage 1'
  },
  {
    id: 'lib_mat_kwik_countdown',
    title: 'Stage 1 Modified Game (12-Ball Rotation Cricket)',
    category: 'match',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior'],
    durationMin: 25,
    players: '10–16 players (2 teams of 5–8)',
    equipment: '2 sets of stumps (14–16m pitch), incrediballs, boundary cones (35–40m), 15m safety ring cones',
    setup: 'Authentic CA Stage 1 match practice: 14–16m pitch, soft/incrediball, NO fielders inside the 15m safety ring (except keeper standing back). Each batter faces a fixed 12-ball stint (retiring on ball count; dismissal swaps strike and deducts 3 runs so everyone bats). Fielders rotate clockwise every over so every player keeps, bowls 1–2 overs, and fields.',
    cues: 'Everyone bats, bowls & keeps · Loud calling between wickets · Respect the 15m safety zone & 2-over bowling cap',
    source: 'CA Junior Formats'
  },
  {
    id: 'lib_mat_continuous_cricket',
    title: 'Continuous Cricket (High-Tempo Oval Game)',
    category: 'match',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 20,
    players: '8–16 players',
    equipment: '2 bats, 2 sets of stumps/cones (14–16m U9–U11; 18m U12–U13), incrediball/tennis ball, boundary cones',
    setup: 'Bowler bowls as soon as the ball returns — batter MUST run every time they hit the ball (around a side cone and back). Fielders can return the ball immediately to the bowler cone to keep tempo sky-high. Rotate batters every 6 balls or on dismissal.',
    cues: 'Quick backing-up and rapid throws · Watch the ball onto the bat even under tempo · Encourage loud team energy',
    source: 'CA Framework'
  },
  {
    id: 'lib_mat_super_over',
    title: 'Pressure Super Over Shootout',
    category: 'match',
    venues: ['centre_wicket', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 20,
    players: '8–14 players',
    equipment: 'Stumps (stage pitch length), boundary cones, incrediball (U9–U11) or match ball (U12+)',
    setup: 'Split into 2 teams for back-to-back 1-over or 2-over shootouts (10–12 runs to win, 2 wickets in hand). Scale pitch length and ball to age stage (keep 15m exclusion ring for U9–U11). Rotate who bowls the pressure over and who faces the final ball so every player experiences clutch execution.',
    cues: 'Breathe & stick to your pre-ball routine · Commit to 1 clear plan per ball · Celebrate backing-up in the field',
    source: 'Academy Standard'
  },
  {
    id: 'lib_mat_battlezone',
    title: 'Battlezone Centre-Wicket (CLA Game-Sense)',
    category: 'match',
    venues: ['centre_wicket', 'oval'],
    levels: ['youth', 'senior'],
    durationMin: 25,
    players: '10–14 players',
    equipment: 'Centre pitch or oval mat, inner-ring cones (25–30m), coloured cones marking 3 bonus zones, scoreboard',
    setup: 'Ian Renshaw & Greg Chappell Constraints-Led flagship: play 4-over blocks with an inner scoring ring and 3 marked "battle zones" (e.g. cover gap, straight V, backward square). Score +3 bonus for cleanly hitting a battle zone along the ground, +1 for quick singles, -1 for 2 consecutive dots, and -5 for a wicket (batters complete their 12–18 ball stint). Rotate zones every over.',
    cues: 'Solve the puzzle in front of you · Bowlers bowl to protect the bonus zones · Batters manipulate gaps with intent',
    source: 'Renshaw / Chappell CLA'
  },
  {
    id: 'lib_mat_do_or_die_chase',
    title: 'Do-or-Die Escalating Over Chase (6, 7, 8...)',
    category: 'match',
    venues: ['centre_wicket', 'oval'],
    levels: ['youth', 'senior'],
    durationMin: 25,
    players: '10–14 players',
    equipment: 'Centre pitch or oval mat, boundary cones, match balls or incrediballs, scoreboard',
    setup: 'Batting pair must score 6 runs in Over 1, 7 in Over 2, 8 in Over 3, 9 in Over 4, and so on (a wicket deducts 3 runs from the over tally). If the pair misses the over target, the next pair comes in! Forces smart strike rotation early and calculated boundary options as the target climbs.',
    cues: 'Take the single off ball 1 to break pressure · Bowlers hunt dots to crank up the required rate · Back up every throw',
    source: 'Youth Academy'
  },
  {
    id: 'lib_mat_plus_minus_innings',
    title: 'Plus-Minus Innings Builder (Value Your Wicket)',
    category: 'match',
    venues: ['centre_wicket', 'nets'],
    levels: ['youth', 'senior'],
    durationMin: 25,
    players: '8–14 players',
    equipment: 'Pitch/nets, match balls, full kit + helmets, scoreboard',
    setup: 'Each batter faces an 18-ball innings with a realistic field. Normal runs count as scored, crisp ground shots through the V earn +1 bonus, and every dismissal deducts -6 runs while the batter stays in to complete their full 18 balls. Rewards patient innings-building and smart risk management over reckless hitting.',
    cues: 'Leave well early & absorb good balls · Punish the bad ball cleanly · Stay composed after a setback',
    source: 'CA Youth Pathway'
  },
  {
    id: 'lib_mat_collapse_rebuild',
    title: 'Scenario: Collapse & Rebuild (3/30 off 6)',
    category: 'match',
    venues: ['centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 25,
    players: 'Full squad (10–14 players)',
    equipment: 'Centre pitch, match balls, full kit, scoreboard',
    setup: 'Batting pair starts at 3/30 after 6 overs with an attacking field set. Objective: bat 4–5 overs without losing a wicket while rotating strike at 4–5 rpo. Wickets add pressure penalties; dot-ball streaks trigger tighter fields.',
    cues: 'Absorb pressure without panicking · Rotate strike off the first 2 balls of each over · Communicate every single',
    source: 'CA Framework'
  },
  {
    id: 'lib_mat_target_chase',
    title: 'Scenario: The Chase (40 off 4 / 45 off 5)',
    category: 'match',
    venues: ['centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 30,
    players: 'Full squad (10–14 players)',
    equipment: 'Centre pitch, match balls, boundary cones, scoreboard',
    setup: 'Set a live target (e.g. 40 runs needed off 4 overs with 2–3 wickets in hand). Each wicket adds +5 runs to the target. Bowlers manage field placements and death plans; batters manage risk and hard running between wickets.',
    cues: 'Captain sets clear field plans · Bowlers bowl to their field · Batters target the short boundary & turn 1s into 2s',
    source: 'CA Framework'
  },
  {
    id: 'lib_mat_powerplay_battle',
    title: 'Powerplay 6-Over Battle (Ring Field)',
    category: 'match',
    venues: ['centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 30,
    players: 'Full squad (10–14 players)',
    equipment: 'Centre pitch, inner-ring cones (25–30m circle), match balls',
    setup: 'Simulate the opening 6 overs with only 2 fielders allowed outside the inner ring. New-ball bowlers hunt early wickets with attacking slips (Stage 2+ legal); openers balance seeing off good balls with punishing width through or over the ring.',
    cues: 'Bowlers pitch full enough to bring slips/bowled into play · Batters leave well & punish anything too full or wide',
    source: 'CA Framework'
  },
  {
    id: 'lib_mat_active_field_setting',
    title: 'Active Field-Shift & Gap Challenge (Dynamic Captaincy)',
    category: 'match',
    venues: ['centre_wicket', 'oval'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '10–14 players',
    equipment: 'Stumps, boundary/ring cones, incrediball or match ball',
    setup: 'Give the captain & bowler a 15-second shot clock to set a field for a 4-ball mini-scenario (e.g. left-hander strong through cover, or defending 8 off 4 balls). Fielders sprint to new positions between every 4-ball block so nobody stands idle. Batters score 2 pts for piercing the target gap; fielders score 2 pts for stopping boundaries or forcing a dot.',
    cues: '15-second sprint reset between blocks · Bowler & captain agree on 1 clear plan · Every fielder knows their exact job (save 1 vs save 4)',
    source: 'CA Game-Sense'
  },

  // =========================================================================
  // REFLECTION & CULTURE (3 drills)
  // =========================================================================
  {
    id: 'lib_ref_weekend_review',
    title: "Reflect on the Weekend's Game",
    category: 'reflection',
    venues: ['nets', 'centre_wicket', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 10,
    players: 'Full squad',
    equipment: 'None (optional whiteboard or match scorecard)',
    setup: 'Gather the squad in a tight circle before or after warm-up. Go around the group for 2–3 standout team moments or effort plays from the weekend game, then agree on 1–2 honest areas to sharpen in tonight session.',
    cues: 'Lead with effort & attitude wins first · Keep feedback constructive & specific · Link every reflection directly to tonight drills',
    source: 'Team Culture'
  },
  {
    id: 'lib_ref_match_plan_cards',
    title: 'Match Role & 3-Second Pre-Ball Routine Huddle',
    category: 'reflection',
    venues: ['nets', 'centre_wicket', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 10,
    players: 'Full squad (pairs then whole group)',
    equipment: 'Optional index cards or whiteboard',
    setup: 'In pairs, each player shares: (1) their #1 batting or bowling superpower for this weekend, and (2) a simple 3-second pre-ball reset routine (e.g. deep breath -> eyes on target -> commit). Keep it light and practical so young players have a mental anchor under match nerves.',
    cues: 'Keep the cue to 3 words max · Focus on what you DO want to execute · Pair up to remind each other on Saturday',
    source: 'CA Mental Skills'
  },
  {
    id: 'lib_ref_weekend_inspire',
    title: "Get Inspired for This Weekend's Game",
    category: 'reflection',
    venues: ['nets', 'centre_wicket', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 10,
    players: 'Full squad',
    equipment: 'None (optional opposition scouting brief or team theme card)',
    setup: 'Close the session with an upbeat, player-led huddle focused on the upcoming weekend match. Share 1 simple team goal, highlight what each player can control (body language, backing up, backing their strengths), and finish on a high note.',
    cues: 'Focus on controllables (energy, intent, teamwork) · Let players voice their own game-day goal · Finish confident and united',
    source: 'Team Culture'
  }
];

export const COACHING_PHILOSOPHY_PRESETS = {
  modern: {
    presetName: 'Modern High-Performance',
    batFootwork: 'modern',
    batBacklift: 'modern',
    batPower: 'modern',
    bowlAction: 'modern',
    bowlBrace: 'modern',
    bowlPriority: 'pace',
    bowlSpin: 'modern',
    drillMethod: 'cla',
    cueStyle: 'external',
    feedbackTone: 'concise',
    trainStructure: 'game_based',
    trainEngagement: 'competitive',
    matchApproach: 'attacking',
    flagTradeoffs: true
  },
  balanced: {
    presetName: 'Balanced Club Coach',
    batFootwork: 'balanced',
    batBacklift: 'balanced',
    batPower: 'balanced',
    bowlAction: 'balanced',
    bowlBrace: 'balanced',
    bowlPriority: 'balanced',
    bowlSpin: 'modern',
    drillMethod: 'balanced',
    cueStyle: 'balanced',
    feedbackTone: 'concise',
    trainStructure: 'balanced',
    trainEngagement: 'player_led',
    matchApproach: 'balanced',
    flagTradeoffs: true
  },
  traditional: {
    presetName: 'Traditional / Classical',
    batFootwork: 'traditional',
    batBacklift: 'traditional',
    batPower: 'traditional',
    bowlAction: 'traditional',
    bowlBrace: 'traditional',
    bowlPriority: 'control',
    bowlSpin: 'traditional',
    drillMethod: 'traditional',
    cueStyle: 'internal',
    feedbackTone: 'detailed',
    trainStructure: 'fundamentals',
    trainEngagement: 'calm_focused',
    matchApproach: 'disciplined',
    flagTradeoffs: false
  },
  junior_cla: {
    presetName: 'Junior / Constraints-Led',
    batFootwork: 'modern',
    batBacklift: 'modern',
    batPower: 'balanced',
    bowlAction: 'modern',
    bowlBrace: 'modern',
    bowlPriority: 'balanced',
    bowlSpin: 'modern',
    drillMethod: 'cla',
    cueStyle: 'external',
    feedbackTone: 'concise',
    trainStructure: 'game_based',
    trainEngagement: 'player_led',
    matchApproach: 'attacking',
    flagTradeoffs: true
  }
};

export const DEFAULT_COACHING_PHILOSOPHY = {
  ...COACHING_PHILOSOPHY_PRESETS.modern,
  customDirectives: ''
};

export const PHILOSOPHY_FIELDS = [
  { key: 'batFootwork', group: 'Batting', label: 'Footwork Model', options: [['modern', 'Modern (Adaptive/Base)'], ['balanced', 'Balanced'], ['traditional', 'Traditional (Big Stride)']] },
  { key: 'batBacklift', group: 'Batting', label: 'Backlift Path', options: [['modern', 'Modern (Natural/2nd Slip)'], ['balanced', 'Balanced'], ['traditional', 'Traditional (Straight)']] },
  { key: 'batPower', group: 'Batting', label: 'Power & Access', options: [['modern', 'Modern (Intent + Options)'], ['balanced', 'Balanced'], ['traditional', 'Traditional (V-First)']] },
  { key: 'bowlAction', group: 'Bowling', label: 'Action Style', options: [['modern', 'Modern (Athletic Efficiency)'], ['balanced', 'Balanced'], ['traditional', 'Traditional (Textbook Side-On)']] },
  { key: 'bowlBrace', group: 'Bowling', label: 'Front-Leg Brace', options: [['modern', 'Modern (Strong Brace)'], ['balanced', 'Balanced'], ['traditional', 'Traditional']] },
  { key: 'bowlPriority', group: 'Bowling', label: 'Pace vs Control', options: [['pace', 'Pace / Threat First'], ['balanced', 'Balanced'], ['control', 'Control / Accuracy First']] },
  { key: 'bowlSpin', group: 'Bowling', label: 'Spin Method', options: [['modern', 'Modern (Revs/Dip/Drift)'], ['traditional', 'Traditional (Loop/Patience)']] },
  { key: 'drillMethod', group: 'Training & Feedback', label: 'Drill Method', options: [['cla', 'Constraints-Led (CLA)'], ['balanced', 'Balanced'], ['traditional', 'Traditional Rep Block']] },
  { key: 'cueStyle', group: 'Training & Feedback', label: 'Coaching Cues', options: [['external', 'External (Outcomes/Targets)'], ['balanced', 'Balanced'], ['internal', 'Internal (Body Parts)']] },
  { key: 'feedbackTone', group: 'Training & Feedback', label: 'Feedback Tone', options: [['concise', 'Concise & Punchy'], ['detailed', 'Detailed & Technical']] },
  { key: 'trainStructure', group: 'Training & Feedback', label: 'Session Structure', options: [['game_based', 'Game-Based / Scenarios'], ['balanced', 'Balanced'], ['fundamentals', 'Fundamentals First']] },
  { key: 'trainEngagement', group: 'Training & Feedback', label: 'Engagement Style', options: [['competitive', 'Competitive Challenges'], ['player_led', 'Player-Led Discovery'], ['calm_focused', 'Calm & Focused']] },
  { key: 'matchApproach', group: 'Match Approach', label: 'Match Mindset', options: [['attacking', 'Attacking / Take Game On'], ['balanced', 'Balanced'], ['disciplined', 'Disciplined / Attrition']] }
];

export function buildPhilosophyPromptSummary(phil) {
  const p = { ...DEFAULT_COACHING_PHILOSOPHY, ...(phil || {}) };
  const lines = [
    `Philosophy Preset: ${p.presetName || 'Custom'}`,
    `Batting: footwork=${p.batFootwork}, backlift=${p.batBacklift}, power=${p.batPower}`,
    `Bowling: action=${p.bowlAction}, brace=${p.bowlBrace}, priority=${p.bowlPriority}, spin=${p.bowlSpin}`,
    `Training: method=${p.drillMethod}, cues=${p.cueStyle}, tone=${p.feedbackTone}, structure=${p.trainStructure}, engagement=${p.trainEngagement}`,
    `Match mindset: ${p.matchApproach}${p.flagTradeoffs ? ' (flag biomechanical trade-offs)' : ''}`
  ];
  const custom = String(p.customDirectives || '').trim();
  if (custom) lines.push(`Custom Coach Directives: ${custom}`);
  return lines.join('\n');
}
