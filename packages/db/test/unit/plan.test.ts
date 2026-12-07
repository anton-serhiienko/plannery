import { describe, expect, it } from 'vitest';
import { currentStep, planProgress, type StepStatus } from '../../src/logic/plan';

const step = (position: number, status: StepStatus) => ({ position, status, id: `s${position}` });

describe('currentStep (description of the day)', () => {
  it('is the first pending step by position, regardless of array order', () => {
    expect(currentStep([step(3, 'pending'), step(1, 'done'), step(2, 'pending')])?.id).toBe('s2');
  });

  it('passes over skipped steps', () => {
    expect(currentStep([step(1, 'done'), step(2, 'skipped'), step(3, 'pending')])?.id).toBe('s3');
  });

  it('is null when there is no plan or every step is finished', () => {
    expect(currentStep([])).toBeNull();
    expect(currentStep([step(1, 'done'), step(2, 'skipped')])).toBeNull();
  });
});

describe('planProgress', () => {
  it('counts statuses and ignores skipped steps in the percentage', () => {
    expect(
      planProgress([step(1, 'done'), step(2, 'skipped'), step(3, 'pending'), step(4, 'done')]),
    ).toEqual({ total: 4, done: 2, skipped: 1, pending: 1, percent: 67 });
  });

  it('handles an empty plan', () => {
    expect(planProgress([]).percent).toBe(0);
  });
});
