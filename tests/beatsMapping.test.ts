import assert from 'node:assert/strict';
import test from 'node:test';
import { beatOfCustomer, suggestBeat } from '../src/utils/beats';

test('suggestBeat matches slash-separated beat names even when stops is empty', () => {
  const beats = [
    { id: 'b1', name: 'Kusumi/Kuntra', active: true, stops: [] },
    { id: 'b2', name: 'Jamankira/Bhojpur/Rengalbeda', active: true, stops: [] },
    { id: 'b3', name: 'Kuchinda Town', active: true, stops: [] },
  ];

  assert.equal(suggestBeat({ city: 'Kuntra' }, beats)?.id, 'b1');
  assert.equal(suggestBeat({ address: 'Main Road, Bhojpur' }, beats)?.id, 'b2');
  assert.equal(suggestBeat({ route: 'Rengalbeda' }, beats)?.id, 'b2');
  assert.equal(suggestBeat({ city: 'Kuchinda Town' }, beats)?.id, 'b3');
  assert.equal(suggestBeat({ city: 'Unknown Village' }, beats), undefined);
});

test('beatOfCustomer matches by beatId first, then normalized route name', () => {
  const beats = [
    { id: 'beat_kuchinda_town', name: 'Kuchinda Town', active: true },
    { id: 'beat_kusumi', name: 'Kusumi/Kuntra', active: true },
  ];

  assert.equal(
    beatOfCustomer({ beatId: 'beat_kuchinda_town', route: 'Old Name' }, beats)?.id,
    'beat_kuchinda_town',
  );
  assert.equal(
    beatOfCustomer({ route: 'kusumi / kuntra' }, beats)?.id,
    'beat_kusumi',
  );
  assert.equal(beatOfCustomer({ route: 'Unmapped' }, beats), undefined);
});
