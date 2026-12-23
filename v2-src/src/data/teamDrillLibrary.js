export const TTP_CATEGORY_META = {
  batting: { label: 'Batting', cls: 'pill-batting' },
  bowling: { label: 'Bowling', cls: 'pill-bowling' },
  fielding: { label: 'Fielding', cls: 'pill-accent' },
  fitness: { label: 'Fitness & Warm-Up', cls: 'pill' },
  match: { label: 'Match Sim', cls: 'pill-accent' },
  reflection: { label: 'Reflection', cls: 'pill' }
};

export const TTP_VENUE_LABELS = {
  nets: 'Nets',
  centre_wicket: 'Centre Wicket',
  oval: 'Just Oval'
};

export const TTP_LEVEL_LABELS = {
  junior: 'Junior (U9–U11)',
  youth: 'Youth / Rep (U12–U15)',
  senior: 'Senior / Grade (U16+)'
};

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
  // BATTING (6)
  {
    id: 'lib_bat_drop_feed_gates',
    title: 'Drop-Feed Straight Drive Gates',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: 'Pairs or 4–8',
    equipment: 'Cones, batting tees or drop-feed balls, bats',
    setup: 'Set two pairs of cone gates 6–8m straight down the ground (mid-off and mid-on). Partner underarms or drop-feeds onto a full length; batter steps to the pitch of the ball and drives cleanly along the ground through the gates.',
    cues: 'Head over front knee · High front elbow · Full bat face through the V · Hold finish pose for 2 seconds',
    source: 'CA Framework'
  },
  {
    id: 'lib_bat_3_strikes_net',
    title: '3-Strikes Pressure Net Game',
    category: 'batting',
    venues: ['nets'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '1 batter + 3–5 bowlers',
    equipment: 'Net, stumps, match balls',
    setup: 'Each batter starts with 3 lives (strikes) for a 15–18 ball stint. Getting out, playing a false/uncontrolled shot, or playing 2 consecutive dot balls in a scoring zone costs 1 strike. Playing a crisp controlled shot in the V or rotating strike earns a strike back.',
    cues: 'Value your wicket · Commit early to front or back foot · Reward disciplined leaving outside off',
    source: 'Academy Standard'
  },
  {
    id: 'lib_bat_gap_zones',
    title: 'Target Zones (The Gap Game)',
    category: 'batting',
    venues: ['nets', 'centre_wicket', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 20,
    players: '4–12 players',
    equipment: 'Coloured cones, bats, balls (tennis/incrediball on oval)',
    setup: 'Place pairs of target cones marking key scoring gaps (extra cover, mid-wicket, square leg, backward point). Batters only score runs when hitting along the ground through the designated gaps. Rotate target gaps every 6 balls.',
    cues: 'Soft hands to manipulate gaps · Wait for the ball under your eyes · Call & run immediately on oval',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_bat_spin_footwork',
    title: 'Spin Footwork & Strike Rotation Circuit',
    category: 'batting',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '2 batters + spinners/throwdowns',
    equipment: 'Cones on pitch marking crease & reach zones, balls',
    setup: 'Mark a "forward press" line 1.5m down the pitch and a "back-foot depth" line near the stumps. Batters must decide early to either get right to the pitch of the ball (drive/sweep) or deep in the crease (cut/punch) with zero half-measures.',
    cues: 'Decide early out of the hand · Stay low through the stride · Use soft hands into leg-side gaps for singles',
    source: 'CA Framework'
  },
  {
    id: 'lib_bat_backfoot_pull_cut',
    title: 'Back-Foot Cut & Pull Reaction Feeds',
    category: 'batting',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: 'Pairs or small groups',
    equipment: 'Side-arm/throwdowns or tennis balls, cones',
    setup: 'Feeder alternates short-outside-off (cut) and short-at-rib/hip (pull) from 12–14m using tennis/incrediballs or side-arm. Batter transfers weight back and across, riding the bounce and hitting down into the turf.',
    cues: 'Back-and-across trigger · Keep eyes level · Roll wrists over the ball to keep pulls/cuts along the ground',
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
    equipment: 'Side-arm, boundary cones, scoreboard',
    setup: 'Batters face 12-ball blocks simulating overs 17–20 (or last 3 overs). Award 4/6 points for clearing designated boundary zones, 2 points for hard-run gaps, -3 for mishits caught inside the ring.',
    cues: 'Stable wide base · Access both sides of the ground · Hold shape through contact rather than over-swinging',
    source: 'CA Framework'
  },

  // BOWLING (6)
  {
    id: 'lib_bowl_corridor_target',
    title: 'Corridor of Uncertainty Target Bowling',
    category: 'bowling',
    venues: ['nets', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 20,
    players: '2–6 bowlers',
    equipment: 'Target mat or 4 flat cones on good length outside off-stump',
    setup: 'Place a 1m x 0.6m target zone on a good length outside off-stump (4th–5th stump line). Bowlers bowl 3-over blocks (tracking CA junior workload caps). Score 2 pts for hitting the mat, 1 pt for top-of-off channel.',
    cues: 'Eyes locked on target through release · High front arm pulling down · Drive chest straight through toward target',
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
    equipment: 'Cones for good length & yorker zones, stumps',
    setup: 'Before each 3-ball mini-over, bowler calls their sequence (e.g. Pace: Stock good length -> Yorker -> Slower ball; Spin: Stock ball -> Quicker arm ball -> Flighted wider delivery). Execute all 3 from the same run-up and arm speed.',
    cues: 'Same run-up rhythm & arm speed · Commit 100% to each variation · Reset breath between deliveries',
    source: 'Academy Standard'
  },
  {
    id: 'lib_bowl_alignment_towel',
    title: 'Crease Alignment & Front-Arm Groove',
    category: 'bowling',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: '2–10 bowlers',
    equipment: 'Cones forming a narrow 1.2m run-up corridor, stumps or target cone',
    setup: 'Place two lines of cones leading into the crease to build a straight, repeatable approach. Bowlers bowl at 70–80% effort focusing purely on straight momentum, braced front leg, and finishing over the front knee.',
    cues: 'Run straight down the railway tracks · Tall gather at back-foot contact · Pull non-bowling elbow cleanly to hip',
    source: 'CA Framework'
  },
  {
    id: 'lib_bowl_yorker_death',
    title: 'Death Bowling Yorker & Wide-Line Challenge',
    category: 'bowling',
    venues: ['nets', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '2–6 bowlers',
    equipment: 'Single stump or target cones at popping crease & wide tramline',
    setup: 'Mark two targets: base of off/middle stump (yorker) and wide outside off-stump tramline. Bowler executes 6-ball death overs alternating targets on the coach call just before the run-up starts.',
    cues: 'Focus on the base of the stumps · Keep head upright at release · Follow through hard past the crease',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_bowl_spin_flight_drift',
    title: 'Spin Loop, Dip & Turn Gate Drill',
    category: 'bowling',
    venues: ['nets', 'oval'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '2–6 spinners',
    equipment: 'Stump or cone 3m in front of target to encourage flight/loop, target cones',
    setup: 'Place a raised barrier/cone or coach cue encouraging spinners to toss the ball above the batter eye-line and land it on a designated spot to beat the outside/inside edge.',
    cues: 'Spin the ball hard first, accuracy second · Finish with bowling shoulder pointing to target · Pivot strongly on front foot',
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
    equipment: '1 stump or tall cone per pair, flat length markers, balls',
    setup: 'Space pairs 16–20m apart across the grass oval with a single target stump at each end and a flat cone on a good length. Bowlers take turns bowling back and forth, scoring 1 pt for hitting the length cone and 3 pts for knocking over the stump.',
    cues: 'Watch the target, not the batter · Smooth balanced follow-through · Track ball count for junior fast bowlers',
    source: 'CA Framework'
  },

  // FIELDING (7)
  {
    id: 'lib_fld_4corner_divots',
    title: 'Four-Corner High-Tempo Fielding (Divots)',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '8–16 players',
    equipment: '4 cones in a 15m square, 2–3 cricket or incrediballs',
    setup: 'Split players evenly at 4 corners of a 15m square. Start with 2 balls rolled/thrown diagonally or around the perimeter; after releasing, players sprint to the back of the next line. Progress from ground balls to flat throws and high catches.',
    cues: 'Call early & loud · Attack the ball on the move · Soft hands & fast transfer to throwing hand',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fld_long_barrier',
    title: 'Attack, Long Barrier & Overarm Throw',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 15,
    players: 'Pairs or 3s (6–14 players)',
    equipment: 'Cones, 1 ball per pair, target stumps',
    setup: 'Feeder rolls firm ground balls from 12m. Fielder sprints forward to attack the ball, drops back knee smoothly into a solid long barrier (no gap between knee and heel), gathers cleanly with two hands, and fires an overarm throw back.',
    cues: 'Attack the ball — do not wait · Head over the ball · Point front shoulder at target on the throw',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fld_runout_pressure',
    title: 'Spin, Attack & Direct-Hit Run-Out Circuit',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 15,
    players: '6–12 players',
    equipment: '1 set of stumps, cones, 6–8 balls',
    setup: 'Fielder starts facing away from the stumps 12m out. On coach shout ("YES!"), fielder spins, attacks a rolling ball with a one-handed pick-up, and fires a flat throw at the single stump — alternating underarm (close) and side-arm/overarm (mid-range).',
    cues: 'Stay low through the pick-up · Eyes on the base of the stump · Keep throwing momentum moving toward target',
    source: 'CA Framework'
  },
  {
    id: 'lib_fld_high_catching',
    title: 'Skier High Catches & Calling Under Pressure',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '6–14 players',
    equipment: 'Bat or fungo/thrower, tennis/incrediballs (juniors) or match balls',
    setup: 'Coach hits high swirling catches into the outfield with two fielders competing for space. Fielders must communicate loudly ("MINE!" / "YOURS!"), get under the ball early with balanced feet, and cushion the catch.',
    cues: 'Loud early call · Get settled under the ball before it drops · Watch the ball all the way into soft fingers',
    source: 'CA Framework'
  },
  {
    id: 'lib_fld_slip_reflex',
    title: 'Close-Catching & Slip Cordon Reactions',
    category: 'fielding',
    venues: ['oval', 'nets', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '4–10 players',
    equipment: 'Slip cradle / katchet ramp or coach with bat, balls',
    setup: 'Set up a 3–4 player slip cordon (or close-in ring) 4–6m from a slip cradle or coach deflecting balls. Rapid-fire catches with players rotating positions every 6 catches. Use soft balls for U9–U11, hard balls for Youth/Senior.',
    cues: 'Low balanced crouch on balls of feet · Relaxed fingers pointing down · Head still — move hands to the ball',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fld_3station_relay',
    title: '3-Station Deep Boundary & Relay Throw',
    category: 'fielding',
    venues: ['oval', 'centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 20,
    players: '8–14 players',
    equipment: 'Stumps, boundary cones, 6 balls',
    setup: 'Station 1: Deep fielder chases a driven ball to the rope, stops cleanly, and fires flat to Station 2 (relay fielder 25m in). Station 2 turns side-on and hits Station 3 (keeper/bowler over the stumps). Time each rep and track clean gathers.',
    cues: 'Relay fielder gets side-on early calling "HERE!" · Flat hard throws on the bounce if long · Keeper takes ball in front of stumps',
    source: 'Academy Standard'
  },
  {
    id: 'lib_fld_wk_glove_go',
    title: 'Wicketkeeping Footwork & Edge Deflections',
    category: 'fielding',
    venues: ['nets', 'oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: '1–4 keepers + 1 feeder',
    equipment: 'Keeping gloves, cones/mini-hurdle, balls, bat/ramp',
    setup: 'Keeper performs a quick lateral step over a flat cone, sets into a balanced crouch as the feeder delivers/deflects balls both down leg-side and outside off. Include standing-up stumping reps for spinners.',
    cues: 'Rise with the bounce of the ball · Stay side-on moving laterally · Soft hands giving back toward the body',
    source: 'Academy Standard'
  },

  // FITNESS & WARM-UP (6)
  {
    id: 'lib_fit_dynamic_pulse',
    title: 'Cricket Dynamic Warm-Up & Movement Literacy',
    category: 'fitness',
    venues: ['oval', 'centre_wicket', 'nets'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 10,
    players: 'Full squad',
    equipment: '4 cones marking a 20m lane',
    setup: 'Progressive 20m shuttles: light jog, high knees, butt kicks, side shuffles, carioca cross-steps, walking lunges with torso twist, leg swings, and 3 progressive build-up strides (60% -> 80% -> 90%) plus shoulder circles.',
    cues: 'No cold sprinting · Quality posture & ankle mobility · Finish with shoulder & thoracic activation for throwing/bowling',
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
    setup: 'Squad forms a 10m circle. Start with 1 ball passed across the circle with loud name calls, then add balls up to 4–5 at once. Progression: call "SWITCH" to reverse direction, or add a squat/drop-to-knee between catches.',
    cues: 'Eye contact + call the receiver name · Stay light on balls of feet · High energy & communication',
    source: 'ECB Game-Sense'
  },
  {
    id: 'lib_fit_run_between_wickets',
    title: '20m Running Between the Wickets & Turns',
    category: 'fitness',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth', 'senior'],
    durationMin: 15,
    players: 'Pairs (full squad in waves)',
    equipment: 'Bats, 2 sets of crease cones 17.68m (or 20m) apart, stopwatch',
    setup: 'Pairs run sharp singles, twos, and threes carrying bats. Practice sliding the bat cleanly over the crease on the turn, turning facing the ball, and calling crisp "YES / NO / WAIT". Time 2s and 3s for friendly competition.',
    cues: 'First 3 steps explosive · Slide bat in front of you — do not jump · Turn facing the fielder so you see the throw',
    source: 'CA Framework'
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
    setup: 'Player starts in athletic fielding ready-position in the center. Coach calls a colour (or drops a ball); player explodes through that gate, decelerates low, and bursts back to center. 6–8 reps with full 20–30s recovery.',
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
    setup: 'Team A hits/throws the ball into the outfield and sprints shuttle runs between two cones while Team B must field the ball and pass it through every player in a relay chain before hitting the stumps to stop the count.',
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

  // MATCH SIMULATION (6)
  {
    id: 'lib_mat_collapse_rebuild',
    title: 'Scenario: Collapse & Rebuild (3/30 off 6)',
    category: 'match',
    venues: ['centre_wicket'],
    levels: ['youth', 'senior'],
    durationMin: 25,
    players: 'Full squad (10–14 players)',
    equipment: 'Centre pitch, match balls, full kit, scoreboard',
    setup: 'Batting pair starts at 3/30 after 6 overs with a realistic attacking field set. Objective: bat 4–5 overs without losing a wicket while rotating strike at 4–5 rpo. Wickets add pressure penalties; dot-ball streaks trigger tighter fields.',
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
    setup: 'Set a live target (e.g. 40 runs needed off 4 overs with 2–3 wickets in hand). Each wicket adds +5 runs to the target. Bowlers manage field placements and death plans; batters manage risk and running between wickets.',
    cues: 'Captain sets clear field plans · Bowlers bowl to their field · Batters target the short boundary & turn 1s into 2s',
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
    equipment: 'Stumps, boundary cones, balls (incrediball on oval or match ball on turf)',
    setup: 'Split into 2 teams for back-to-back 1-over or 2-over shootouts (10–12 runs to win, 2 wickets in hand). Rotate who bowls the pressure over and who faces the final ball so every player experiences clutch execution.',
    cues: 'Breathe & stick to your pre-ball routine · Commit to 1 clear plan per ball · Celebrate backing-up in the field',
    source: 'Academy Standard'
  },
  {
    id: 'lib_mat_continuous_cricket',
    title: 'Continuous Cricket (Game-Sense Oval Game)',
    category: 'match',
    venues: ['oval', 'centre_wicket'],
    levels: ['junior', 'youth'],
    durationMin: 20,
    players: '8–16 players',
    equipment: '2 bats, 2 sets of stumps/cones, incrediball/tennis ball, boundary cones',
    setup: 'Bowler bowls as soon as the ball returns — batter MUST run every time they hit the ball (around a side cone and back). Fielders can bowl immediately once the ball is back at the bowler cone, keeping tempo sky-high.',
    cues: 'Quick backing-up and rapid throws · Watch the ball onto the bat even under tempo · Encourage loud team energy',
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
    equipment: 'Centre pitch, inner-ring cones (30-yard circle), match balls',
    setup: 'Simulate the opening 6 overs with only 2 fielders allowed outside the 30-yard circle. New-ball bowlers hunt early wickets with attacking slips; openers balance seeing off good balls with punishing width over or through the ring.',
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

  // REFLECTION (2)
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
