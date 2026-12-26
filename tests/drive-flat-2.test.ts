import { describe } from 'vitest';
import { EVERY } from './helpers/drive';
import { flatSuite } from './helpers/driveFlat';

// (in two files, so that they run side by side)
describe('test drive: every vehicle on a flat floor, the other half', () => flatSuite(EVERY.filter((_, i) => i % 2 === 1)));
