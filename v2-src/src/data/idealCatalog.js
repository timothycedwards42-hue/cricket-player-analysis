import { getLocalJson, setLocalJson } from '../config.js';

export const SHOT_LABELS = {
  cover_drive: 'Front-Foot Cover Drive',
  square_drive: 'Square Drive',
  straight_drive: 'Straight / On Drive',
  back_punch: 'Back-Foot Punch (Off Side)',
  pull_shot: 'Pull Shot',
  hip_flick: 'Hip Flick',
  sweep_shot: 'Sweep Shot',
  forward_defence: 'Forward Defence',
  cut_shot: 'Square Cut',
  fast_bowling: 'Fast Bowling Action'
};

export const ANGLE_LABELS = {
  front: 'Front-On',
  side_off: 'Side-On (Off)',
  side_leg: 'Side-On (Leg)',
  behind: 'Behind'
};

export const PHASE_LABELS = {
  setup: 'Setup / Stance',
  trigger: 'Trigger / Backlift',
  stride: 'Stride / Plant',
  impact: 'Impact / Contact',
  extension: 'Extension',
  finish: 'Final Pose'
};

export const PHASE_SHORT_LABELS = {
  setup: 'Setup',
  trigger: 'Trigger',
  stride: 'Stride',
  impact: 'Impact',
  extension: 'Ext',
  finish: 'Final'
};

export const PHASE_ORDER = ['setup', 'trigger', 'stride', 'impact', 'extension', 'finish'];

export const BUILTIN_IDEAL_STILLS = [
  // Cover Drive (Front-On, Side-On Off, Side-On Leg)
  { id: 'bi_cd_f_setup', shot: 'cover_drive', angle: 'front', phase: 'setup', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/front_setup.jpg', builtin: true },
  { id: 'bi_cd_f_impact', shot: 'cover_drive', angle: 'front', phase: 'impact', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/front_impact.jpg', builtin: true },
  { id: 'bi_cd_f_finish', shot: 'cover_drive', angle: 'front', phase: 'finish', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/front_final.jpg', builtin: true },
  { id: 'bi_cd_so_setup', shot: 'cover_drive', angle: 'side_off', phase: 'setup', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/side_off_setup.jpg', builtin: true },
  { id: 'bi_cd_so_impact', shot: 'cover_drive', angle: 'side_off', phase: 'impact', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/side_off_impact.jpg', builtin: true },
  { id: 'bi_cd_so_finish', shot: 'cover_drive', angle: 'side_off', phase: 'finish', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/side_off_final.jpg', builtin: true },
  { id: 'bi_cd_sl_setup', shot: 'cover_drive', angle: 'side_leg', phase: 'setup', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/side_leg_setup.jpg', builtin: true },
  { id: 'bi_cd_sl_impact', shot: 'cover_drive', angle: 'side_leg', phase: 'impact', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/side_leg_impact.jpg', builtin: true },
  { id: 'bi_cd_sl_finish', shot: 'cover_drive', angle: 'side_leg', phase: 'finish', hand: 'rhb', source: 'CoachCricXI', url: '../assets/ideal-shots/cover_drive/side_leg_final.jpg', builtin: true },
  // Pull Shot (Side-On Leg)
  { id: 'bi_ps_sl_setup', shot: 'pull_shot', angle: 'side_leg', phase: 'setup', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/pull_shot/side_setup.jpg', builtin: true },
  { id: 'bi_ps_sl_impact', shot: 'pull_shot', angle: 'side_leg', phase: 'impact', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/pull_shot/side_impact.jpg', builtin: true },
  { id: 'bi_ps_sl_finish', shot: 'pull_shot', angle: 'side_leg', phase: 'finish', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/pull_shot/side_final.jpg', builtin: true },
  // Back-Foot Punch (Front-On, Side-On Off)
  { id: 'bi_bp_f_setup', shot: 'back_punch', angle: 'front', phase: 'setup', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/backfoot_punch/front_setup.jpg', builtin: true },
  { id: 'bi_bp_f_impact', shot: 'back_punch', angle: 'front', phase: 'impact', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/backfoot_punch/front_impact.jpg', builtin: true },
  { id: 'bi_bp_f_finish', shot: 'back_punch', angle: 'front', phase: 'finish', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/backfoot_punch/front_final.jpg', builtin: true },
  { id: 'bi_bp_so_setup', shot: 'back_punch', angle: 'side_off', phase: 'setup', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/backfoot_punch/side_setup.jpg', builtin: true },
  { id: 'bi_bp_so_impact', shot: 'back_punch', angle: 'side_off', phase: 'impact', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/backfoot_punch/side_impact.jpg', builtin: true },
  { id: 'bi_bp_so_finish', shot: 'back_punch', angle: 'side_off', phase: 'finish', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/backfoot_punch/side_final.jpg', builtin: true },
  // Straight Drive (Side-On Off, Behind)
  { id: 'bi_sd_so_setup', shot: 'straight_drive', angle: 'side_off', phase: 'setup', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/straight_drive/side_setup.jpg', builtin: true },
  { id: 'bi_sd_so_impact', shot: 'straight_drive', angle: 'side_off', phase: 'impact', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/straight_drive/side_impact.jpg', builtin: true },
  { id: 'bi_sd_so_finish', shot: 'straight_drive', angle: 'side_off', phase: 'finish', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/straight_drive/side_final.jpg', builtin: true },
  { id: 'bi_sd_bh_setup', shot: 'straight_drive', angle: 'behind', phase: 'setup', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/straight_drive/behind_setup.jpg', builtin: true },
  { id: 'bi_sd_bh_impact', shot: 'straight_drive', angle: 'behind', phase: 'impact', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/straight_drive/behind_impact.jpg', builtin: true },
  { id: 'bi_sd_bh_finish', shot: 'straight_drive', angle: 'behind', phase: 'finish', hand: 'rhb', source: 'Coach Reference', url: '../assets/ideal-shots/straight_drive/behind_final.jpg', builtin: true }
];

const HIDDEN_BUILTINS_KEY = 'hidden_builtins';

export function getHiddenBuiltins() {
  const arr = getLocalJson(HIDDEN_BUILTINS_KEY, []);
  return new Set(Array.isArray(arr) ? arr : []);
}

export function hideBuiltinStill(id) {
  if (!id) return;
  const set = getHiddenBuiltins();
  set.add(id);
  setLocalJson(HIDDEN_BUILTINS_KEY, Array.from(set));
}

export function restoreHiddenBuiltins() {
  setLocalJson(HIDDEN_BUILTINS_KEY, []);
}

export function getIdealClipAutoLabel(clip, pool = []) {
  const shotKey = String(clip?.idealShotKey || '').trim();
  const angleKey = String(clip?.idealAngleKey || '').trim();
  const shotLabel = shotKey && SHOT_LABELS[shotKey] ? SHOT_LABELS[shotKey] : '';
  const angleLabel = angleKey && ANGLE_LABELS[angleKey] ? ANGLE_LABELS[angleKey] : '';
  const base = [shotLabel, angleLabel].filter(Boolean).join(' · ') || 'Untagged Clip';

  const srcPool = Array.isArray(pool) ? pool : [];
  const group = srcPool
    .filter((x) => String(x?.idealShotKey || '').trim() === shotKey && String(x?.idealAngleKey || '').trim() === angleKey)
    .sort((a, b) => String(a?.savedAt || a?.id || '').localeCompare(String(b?.savedAt || b?.id || '')));

  if (group.length > 1) {
    const idx = group.findIndex((x) => x?.id === clip?.id);
    if (idx >= 0) return `${base} ${idx + 1}`;
  }
  return base;
}

export function findBestModelClipForFinding(modelClips, { discipline = 'batting', clipType = '', themeKey = '' } = {}) {
  const list = Array.isArray(modelClips) ? modelClips : [];
  if (!list.length) return null;
  const text = `${clipType} ${themeKey}`.toLowerCase();

  let best = null;
  let bestScore = -1;
  for (const mc of list) {
    let score = 0;
    const mcDisc = mc.role === 'bowling' ? 'bowling' : 'batting';
    if (mcDisc === (discipline === 'bowling' ? 'bowling' : 'batting')) score += 4;

    const shotKey = String(mc.idealShotKey || '').toLowerCase();
    const shotLabel = (SHOT_LABELS[shotKey] || '').toLowerCase();
    if (shotKey && text.includes(shotKey.replace(/_/g, ' '))) score += 8;
    else if (shotLabel) {
      const words = shotLabel.split(/[^a-z]+/).filter((w) => w.length >= 4 && w !== 'front' && w !== 'foot' && w !== 'side' && w !== 'shot');
      for (const w of words) {
        if (text.includes(w)) score += 3;
      }
    }
    if (mc.idealShotKey) score += 1;
    if (mc.idealAngleKey) score += 1;

    if (score > bestScore) {
      bestScore = score;
      best = mc;
    }
  }
  return bestScore >= 4 ? best : null;
}
