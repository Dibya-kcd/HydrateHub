import test from 'node:test';
import assert from 'node:assert/strict';
import { sizeTheme, sizeStripe, productPackGroup } from '../src/utils/sizeColor';

const VOLUMES = [150, 200, 250, 330, 400, 500, 600, 750, 1000, 1500, 2000, 2250];
const PACKS = ['PET', 'Can', 'Glass', 'Tetra', 'Crate'] as const;

test('every (pack type × capacity) combination has a unique hex colour', () => {
  const seen = new Map<string, string>();
  for (const pack of PACKS) {
    for (const vol of VOLUMES) {
      const theme = sizeTheme(vol, `Sample ${pack} ${vol}ml`, pack);
      const combo = `${productPackGroup({ pack }).key}:${vol}ml`;
      const existing = seen.get(theme.hex);
      assert.equal(
        existing,
        undefined,
        `Collision between ${combo} and ${existing} on hex ${theme.hex}`,
      );
      seen.set(theme.hex, combo);
    }
  }
  assert.equal(seen.size, PACKS.length * VOLUMES.length);
});

test('150ml Can and 150ml PET have clearly distinct colours and chip palettes', () => {
  const pet150 = sizeTheme(150, 'Cola 150ml', 'PET');
  const can150 = sizeTheme(150, 'Cola 150ml', 'Can');
  const glass150 = sizeTheme(150, 'Cola 150ml', 'Glass');
  const tetra150 = sizeTheme(150, 'Juice 150ml', 'Tetra');

  assert.notEqual(pet150.hex, can150.hex);
  assert.notEqual(pet150.chip, can150.chip);
  assert.notEqual(can150.hex, glass150.hex);
  assert.notEqual(pet150.hex, glass150.hex);
  assert.notEqual(can150.hex, tetra150.hex);
  assert.notEqual(
    sizeStripe(150, 'Cola 150ml', 'Can').borderLeftColor,
    sizeStripe(150, 'Cola 150ml', 'PET').borderLeftColor,
  );
});

test('pack inference from name differentiates Can vs PET even when pack prop is omitted', () => {
  const canFromName = sizeTheme(150, 'Coke 150ml Can');
  const petFromName = sizeTheme(150, 'Coke 150ml PET');
  assert.notEqual(canFromName.hex, petFromName.hex);
});

test('icon tile and glyph sizes increase monotonically across capacities', () => {
  let prevMd = 0;
  let prevSm = 0;
  for (const vol of VOLUMES) {
    const t = sizeTheme(vol, 'Drink', 'PET');
    assert.ok(t.tileMd >= prevMd, `tileMd should not shrink at ${vol}ml`);
    assert.ok(t.tileSm >= prevSm, `tileSm should not shrink at ${vol}ml`);
    prevMd = t.tileMd;
    prevSm = t.tileSm;
  }
  assert.ok(sizeTheme(2000, 'Drink', 'PET').tileMd > sizeTheme(150, 'Drink', 'PET').tileMd);
  assert.ok(sizeTheme(500, 'Drink', 'Can').tileMd > sizeTheme(150, 'Drink', 'Can').tileMd);
});
