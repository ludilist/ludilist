import { describe, expect, it } from 'vitest';
import { ageTrack, playersTrack, playtimeTrack } from '../src/lib/tracks';

const states = (track: { state: string }[]) => track.map((b) => b.state[0]).join('');
const labels = (track: { label: string }[]) => track.map((b) => b.label);

describe('playersTrack', () => {
  it('fills the boxes from the minimum to the maximum player count', () => {
    const track = playersTrack(2, 5);
    expect(labels(track)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8+']);
    expect(states(track)).toBe('bffffbbb');
  });

  it('fills a single box when only one count is known', () => {
    expect(states(playersTrack(4, null))).toBe('bbbfbbbb');
    expect(states(playersTrack(null, 2))).toBe('bfbbbbbb');
  });

  it('fills the last box for every count above eight', () => {
    expect(states(playersTrack(6, 12))).toBe('bbbbbfff');
    expect(states(playersTrack(10, 20))).toBe('bbbbbbbf');
  });

  it('dots every box when the player count is unknown', () => {
    expect(states(playersTrack(null, null))).toBe('nnnnnnnn');
  });
});

describe('playtimeTrack', () => {
  it('fills the steps covered by the play time range', () => {
    const track = playtimeTrack(30, 60);
    expect(labels(track)).toEqual(['15', '30', '45', '60', '90', '120', '180+']);
    expect(states(track)).toBe('bfffbbb');
  });

  it('fills the next step up when the play time falls between two steps', () => {
    expect(states(playtimeTrack(40, 40))).toBe('bbfbbbb');
    expect(states(playtimeTrack(100, null))).toBe('bbbbbfb');
  });

  it('fills the last box for anything longer than two hours', () => {
    expect(states(playtimeTrack(120, 240))).toBe('bbbbbff');
    expect(states(playtimeTrack(360, 360))).toBe('bbbbbbf');
  });

  it('dots every box when the play time is unknown', () => {
    expect(states(playtimeTrack(null, null))).toBe('nnnnnnn');
  });
});

describe('ageTrack', () => {
  it('fills every step from the minimum age up', () => {
    const track = ageTrack(8);
    expect(labels(track)).toEqual(['4', '6', '8', '10', '12', '14', '16', '18']);
    expect(states(track)).toBe('bbffffff');
  });

  it('hatches the step that the minimum age cuts in two', () => {
    expect(states(ageTrack(7))).toBe('bpffffff');
    expect(states(ageTrack(13))).toBe('bbbbpfff');
  });

  it('fills everything for the youngest players and only the last box for adults', () => {
    expect(states(ageTrack(3))).toBe('ffffffff');
    expect(states(ageTrack(21))).toBe('bbbbbbbf');
  });

  it('dots every box when the minimum age is unknown', () => {
    expect(states(ageTrack(null))).toBe('nnnnnnnn');
  });
});
