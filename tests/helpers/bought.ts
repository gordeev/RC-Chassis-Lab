import { buildAssembly } from '../../src/assembly/build';
import { checkAssembly } from '../../src/assembly/check';
import { makeCheckOps } from '../../src/cad/checkOps';
import type { Config } from '../../src/model/config';
import { motorMock } from '../../src/parts/components';
import { evalForTests } from './checkRun';

/** What is wrong with the bought parts of a build: screws past their holes, a motor's body in another part. */
export async function wrong(cfg: Config): Promise<string[]> {
  const asm = buildAssembly(cfg);
  const { ev, meshes } = await evalForTests(asm);
  const ops = makeCheckOps(ev, asm, meshes);
  const res = checkAssembly(asm, ops, { clearance: cfg.body.clearance, maxAngle: null, withMeshes: false });
  const out = res.warnings.filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg);
  out.push(...res.clashes.map((c) => `${c.a} x ${c.b}: ${c.volume.toFixed(1)}`));
  const body = motorMock(cfg.motor, { shaft: false, tab: false });
  for (const I of asm.instances) if (I.part === 'motor') {
    for (const J of asm.instances) if (J !== I) {
      const v = ops.probe!(body, I.m, J.part, J.m);
      if (v > 0.5) out.push(`motor body in ${J.part}: ${v.toFixed(1)}`);
    }
  }
  return out;
}
