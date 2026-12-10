/// <reference types="jest" />
import urgencyCases from '../../../backend/tests/urgency-cases.json';
import { estimatedExpiry, urgencyFor } from './format';

// The server's own test reads the same cases (backend/tests/test_expiry.py), so both rules stay in step.
describe('urgencyFor', () => {
  it.each(urgencyCases)('$days_left days left with a threshold of $soon_threshold_days is $urgency', (c) => {
    expect(urgencyFor(c.days_left, c.soon_threshold_days)).toBe(c.urgency);
  });
});

describe('estimatedExpiry', () => {
  const shelfLife = { shelf_life_days: { fridge: 2, freezer: 270, pantry: 180 } };

  it('counts the shelf life of the new place from the day of the move', () => {
    expect(estimatedExpiry(shelfLife, 'fridge', '2026-12-30')).toBe('2027-01-01');
    expect(estimatedExpiry(shelfLife, 'freezer', '2026-12-01')).toBe('2027-08-28');
    expect(estimatedExpiry(shelfLife, 'pantry', '2028-02-28')).toBe('2028-08-26'); // a leap year
  });
});
