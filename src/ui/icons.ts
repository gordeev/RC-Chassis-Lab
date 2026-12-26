/** Inline stroke icons (24×24, currentColor). */
const P = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICONS: Record<string, string> = {
  ruler: P('<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>'),
  wheel: P('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>'),
  track: P('<rect x="2" y="8" width="20" height="9" rx="4.5"/><circle cx="6.5" cy="12.5" r="2"/><circle cx="12" cy="12.5" r="2"/><circle cx="17.5" cy="12.5" r="2"/>'),
  auger: P('<path d="M3 8h15l3 4-3 4H3z"/><path d="M5 18 9 6M10 18l4-12M15 18l3.5-10"/>'),
  gear: P('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4 5.3 5.3"/><circle cx="12" cy="12" r="6.5"/>'),
  spring: P('<path d="M7 3h10M7 21h10"/><path d="M7 6l10 2-10 2 10 2-10 2 10 2-10 2"/>'),
  steer: P('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M3.5 10h6.5M14 10h6.5M12 14v7"/>'),
  motor: P('<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 10h3v4h-3M19 12h3M6 7V5M10 7V5"/>'),
  battery: P('<rect x="2" y="7" width="18" height="10" rx="2"/><path d="M22 11v2M6 10v4M10 10v4"/>'),
  chip: P('<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'),
  printer: P('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>'),
  share: P('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>'),
  download: P('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'),
  save: P('<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h8V3M8 21v-7h8v7"/>'),
  open: P('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  explode: P('<path d="M12 3v5M12 16v5M3 12h5M16 12h5M5.6 5.6l3.5 3.5M14.9 14.9l3.5 3.5M18.4 5.6l-3.5 3.5M9.1 14.9l-3.5 3.5"/>'),
  xray: P('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  dims: P('<path d="M3 7v10M21 7v10M3 12h18M7 9l-4 3 4 3M17 9l4 3-4 3"/>'),
  screw: P('<path d="M7 3h10v4H7z"/><path d="M10 7v13l2 2 2-2V7"/><path d="m9 11 6-1.5M9 14.5l6-1.5M9 18l6-1.5"/>'),
  box: P('<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>'),
  move: P('<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'),
  fit: P('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  snow: P('<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5"/>'),
  camera: P('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  undo: P('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  redo: P('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
  reset: P('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/>'),
  edit: P('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  rotate: P('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  warn: P('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>'),
  info: P('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
  error: P('<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>'),
  ok: P('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
  plus: P('<path d="M12 5v14M5 12h14"/>'),
  close: P('<path d="M6 6l12 12M18 6 6 18"/>'),
  chevron: P('<path d="m9 6 6 6-6 6"/>'),
  cart: P('<path d="M3 4h2l2.5 11h11L21 8H7"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>'),
  layers: P('<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>'),
  flag: P('<path d="M5 21V4h13l-2.5 4.5L18 13H5"/>'),
  menu: P('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  sliders: P('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
};

/** Side-view silhouettes for the chassis type cards (96×48). */
const S = (body: string) => `<svg viewBox="0 0 96 48" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const CHASSIS_ART: Record<string, string> = {
  buggy: S('<circle cx="22" cy="34" r="9"/><circle cx="74" cy="34" r="9"/><path d="M8 26h18l8-8h22l10 8h22"/><path d="M34 18l-4 8M58 18l4 8"/><circle cx="22" cy="34" r="3"/><circle cx="74" cy="34" r="3"/>'),
  truck: S('<circle cx="22" cy="34" r="9.5"/><circle cx="74" cy="34" r="9.5"/><path d="M6 24h84v-6H60l-6-8H36v14"/><path d="M14 24v4M82 24v4"/><circle cx="22" cy="34" r="3.5"/><circle cx="74" cy="34" r="3.5"/>'),
  crawler: S('<circle cx="20" cy="33" r="11"/><circle cx="76" cy="33" r="11"/><path d="M8 18h80M20 18v4M76 18v4M30 18c4 6 12 6 16 0M50 18c4 6 12 6 16 0"/><path d="M40 18V10h16v8"/><circle cx="20" cy="33" r="4"/><circle cx="76" cy="33" r="4"/>'),
  tank: S('<rect x="8" y="26" width="80" height="16" rx="8"/><circle cx="18" cy="34" r="5"/><circle cx="34" cy="36" r="4"/><circle cx="48" cy="36" r="4"/><circle cx="62" cy="36" r="4"/><circle cx="78" cy="34" r="5"/><path d="M20 26V18h52v8M44 18v-6h22"/>'),
  skid: S('<circle cx="22" cy="34" r="8"/><circle cx="74" cy="34" r="8"/><rect x="12" y="18" width="72" height="8" rx="2"/><rect x="34" y="10" width="28" height="8" rx="1.5"/><circle cx="22" cy="34" r="2.5"/><circle cx="74" cy="34" r="2.5"/>'),
  screw: S('<path d="M10 28h62l14 7-14 7H10z"/><path d="M14 45l8-20M28 45l8-20M42 45l8-20M56 45l8-20M70 44l6-14"/><path d="M8 24h72M22 24v-8h30v8"/>'),
};

export const icon = (name: string) => ICONS[name] ?? ICONS.info;
