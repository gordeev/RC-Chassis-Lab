/**
 * Which settings shape a part: config path prefixes per part id, for the
 * "selected part -> only its settings" side panel. A prefix matches the path
 * itself and everything under it ('servo' matches 'servo.bodyL').
 */

const RULES: [RegExp, string[]][] = [
  // idler gear of the centre transmission and its shaft (before the axle rule: 'axle-trans-idler')
  [/^(trans-idler|axle-trans-idler)/, ['drive.module', 'drive.pinion', 'drive.spur', 'drive.gearWidth', 'drive.layout', 'drive.axleD', 'motor', 'body.width', 'make.gears', 'make.driveshafts']],
  [/^tyre/, ['wheels.d', 'wheels.w', 'wheels.tread', 'wheels.rimRatio', 'make.tires']],
  [/^(rim|beadlock-ring|hex-hub)/, ['wheels', 'drive.axleD']],
  [/^collar/, ['drive.axleD', 'wheels.hub']],
  // the steering servo sits on two arms of the front housing's top half
  [/^axle-front-top$/, ['drive', 'body.track', 'body.trackRear', 'wheels.w', 'wheels.hub', 'suspension.kind', 'steering.maxAngle', 'servo']],
  [/^axle-(front|rear)-(top|bottom)$/, ['drive', 'body.track', 'body.trackRear', 'wheels.w', 'wheels.hub', 'suspension.kind', 'steering.maxAngle']],
  [/^(c-hub-plate|knuckle|stub-axle|front-beam)/, ['steering', 'body.track', 'wheels.d', 'wheels.w', 'wheels.hub', 'drive.axleD']],
  [/^(axle-|axle$)/, ['drive.axleD', 'body.track', 'body.trackRear', 'wheels.w', 'wheels.hub', 'make.axles']],
  [/^(susp-link|link-hanger)/, ['suspension', 'body.clearance', 'body.wheelbase', 'body.width', 'make.links']],
  [/^(tie-rod|link|drag-link)/, ['steering', 'servo', 'body.track', 'make.links']],
  [/^(servo|horn-ext)/, ['steering', 'servo']],
  [/^(motor|tt-cradle|bearing-block)/, ['motor', 'drive.mountWall', 'drive.motorTurn', 'drive.motorsPerSide', 'drive.axleD', 'drive.module', 'drive.pinion', 'drive.spur', 'drive.gearWidth', 'body.clearance']],
  [/^(pinion|spur|ring|bevel-pinion)/, ['drive.module', 'drive.pinion', 'drive.spur', 'drive.ring', 'drive.ringPinion', 'drive.gearWidth', 'drive.bevelModule', 'drive.bevelFace', 'drive.axleD', 'motor.shaftD', 'make.gears']],
  [/^(transmission|gear-guard)/, ['drive', 'motor', 'make.gears']],
  [/^(driveshaft|ds-|uj-|drive-joint)/, ['drive.layout', 'drive.axleD', 'body.wheelbase', 'make.driveshafts']],
  [/^battery/, ['battery', 'place.battery']],
  [/^(board-|electronics-deck|deck-post)/, ['boards', 'place.deck', 'body.wheelbase', 'body.width']],
  [/^(leaf-spring|spring-hanger|shock)/, ['suspension', 'body.clearance', 'make.leafSprings', 'make.shocks']],
  [/^(track-link|sprocket|idler|road-wheel|side-plate)/, ['tracks', 'body.track', 'body.wheelbase', 'body.clearance']],
  [/^micro-(beam|cover|bracket)/, ['drive.motorAt', 'drive.axleD', 'drive.bearing', 'drive.module', 'drive.pinion', 'drive.spur', 'drive.gearWidth', 'motor', 'servo', 'steering', 'body.track', 'body.trackRear', 'body.width', 'wheels.w', 'suspension']],
  [/^micro-(plate|floor)/, ['body', 'suspension', 'steering.maxAngle', 'steering.armLen', 'wheels.d', 'battery', 'boards']],
  [/^wish-/, ['suspension', 'steering.maxAngle', 'steering.armLen', 'body.track', 'body.clearance', 'wheels.d', 'wheels.w', 'drive.axleD']],
  [/^auger/, ['augers', 'motor', 'body.track', 'body.length', 'body.width', 'drive.axleD', 'drive.bearing', 'drive.module', 'drive.spur', 'drive.pinion']],
  [/^(chassis-plate|bumper|hull-plate|tray|top-deck|frame-rail|rail-splice|cross-member)/, ['body']],
];

/** Config path prefixes that shape part `id`; null = not known, show every setting. */
export function partParams(id: string): string[] | null {
  for (const [re, paths] of RULES) if (re.test(id)) return paths;
  return null;
}

/** Does config path `path` fall under one of `prefixes`? */
export function pathIn(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => path === p || path.startsWith(p + '.'));
}
