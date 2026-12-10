import { describe, expect, it } from 'vitest';
import { gameInfobox } from '../src/lib/wikipedia/infobox';

describe('gameInfobox', () => {
  it('reads the parameters of the German, English and French game infoboxes', () => {
    expect(gameInfobox('{{Infobox Spiel\n| Name = Azul\n| Mitspieler= 2–4\n}}\nText', 'de')?.get('mitspieler')).toBe('2–4');
    expect(gameInfobox('{{short description|x}}{{Infobox game\n| players = 2–4\n}}', 'en')?.get('players')).toBe('2–4');
    expect(gameInfobox('{{Infobox Jeu|nom=Azul|joueurs mini=2}}', 'fr')?.get('joueurs mini')).toBe('2');
  });

  it('reads the English infobox under its other names, whatever the case', () => {
    expect(gameInfobox('{{infobox Wargame\n| players = 2\n}}', 'en')?.get('players')).toBe('2');
  });

  it('keeps links and nested templates whole', () => {
    const box = gameInfobox('{{Infobox game\n| publisher = [[Asmodee|Days of Wonder]]\n| players = {{ubl|1–5|1–7}}\n| ages = 10+\n}}', 'en');
    expect(Object.fromEntries(box!)).toEqual({ publisher: '[[Asmodee|Days of Wonder]]', players: '{{ubl|1–5|1–7}}', ages: '10+' });
  });

  it('ignores comments, references and empty parameters', () => {
    const box = gameInfobox('{{Infobox game\n| date = 2017<!-- first | edition --><ref name="a">{{cite|year=2015}}</ref><ref name="b" />\n| ages = \n}}', 'en');
    expect(Object.fromEntries(box!)).toEqual({ date: '2017' });
  });

  it('is null without a game infobox, or with another one', () => {
    expect(gameInfobox('Catan is a game.', 'en')).toBeNull();
    expect(gameInfobox('{{Infobox game show\n| players = 2\n}}', 'en')).toBeNull();
    expect(gameInfobox('{{Infobox video game\n| players = 2\n}}', 'en')).toBeNull();
  });

  it('is null when the article describes several games: no telling which one is the game', () => {
    expect(gameInfobox('{{Infobox Spiel|Name=A}}\n{{Infobox Spiel|Name=B}}', 'de')).toBeNull();
  });

  it('is null when the infobox is never closed', () => {
    expect(gameInfobox('{{Infobox Spiel|Name=A\n| Dauer = [[x', 'de')).toBeNull();
  });
});
