import { describe, expect, it } from 'vitest';
import committed from '../../../firmware/desk_controller/display_assets.h?raw';
import { firmwareAssets } from './firmwareAssets';

describe('firmware display assets', () => {
  it('display_assets.h matches the default scene and icons (run `npm run gen:display` if this fails)', () => {
    expect(committed.replace(/\r\n/g, '\n')).toBe(firmwareAssets());
  });
});
