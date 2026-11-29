/**
 * Jämför lastsäkringens data med de sparade källtexterna (fångar avskrivningsfel):
 *  docs/sources/tsfs_2017_25_lastsakring_utdrag_2026-11-28.txt
 *  docs/sources/eu_bpg_lastsakring_2014_utdrag_2026-11-28.txt
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LASHING } from '../src/physics/lashing';
import { BLOCKING_MAX_FREE, FRICTION_TABLE, SECURING_REQ, WALL_STRENGTH } from '../src/physics/securing';

const tsfs = readFileSync(new URL('../docs/sources/tsfs_2017_25_lastsakring_utdrag_2026-11-28.txt', import.meta.url), 'utf8');
const bpg = readFileSync(new URL('../docs/sources/eu_bpg_lastsakring_2014_utdrag_2026-11-28.txt', import.meta.url), 'utf8');
const sv = (x: number) => x.toString().replace('.', ',');
const flat = (s: string) => s.replace(/\s+/g, ' ');

describe('TSFS 2017:25', () => {
  it('7 §: 0,8 framåt, 0,5 i sidled, 0,5 bakåt', () => {
    const t = flat(tsfs);
    expect(t).toContain(`I färdriktning (framåt): ${sv(SECURING_REQ.forward)} gånger lastens vikt`);
    expect(t).toContain(`I sidled: ${sv(SECURING_REQ.sideways)} gånger lastens vikt`);
    expect(t).toContain(`Mot färdriktning (bakåt): ${sv(SECURING_REQ.backward)} gånger lastens vikt`);
  });
  it('8 § allmänt råd: 0,6 i sidled vid tipprisk; 16 §: högst 15 cm', () => {
    const t = flat(tsfs);
    expect(t).toContain(`bör lasten i sidled säkras med ${sv(SECURING_REQ.sidewaysTipping)} gånger lastvikten`);
    expect(t).toContain(`vara högst ${BLOCKING_MAX_FREE * 100} cm`);
  });
  it('bilaga 1: varje friktionsrad i appen finns i tabellen med samma värde', () => {
    const lines = tsfs.split('\n').map((l) => flat(l).trim());
    for (const f of FRICTION_TABLE) {
      if (f.id === 'none') {
        expect(flat(tsfs)).toContain('Friktionsfaktor μ = 0,2 ska användas om');
        continue;
      }
      const label = f.id === 'rubber' ? 'Gummi' : f.label;
      const line = lines.find((l) => l.startsWith(label));
      expect(line, label).toBeDefined();
      expect(line!.endsWith(sv(f.mu)), `${label}: ${line}`).toBe(true);
    }
    expect(flat(tsfs)).toContain('Används högre värde än 0,2 för friktionsfaktorn μ krävs intyg');
  });
});

describe('EU:s riktlinjer (EN 12642 och EN 12195-1)', () => {
  const t = flat(bpg);
  it('väggarnas provkrav L och XL', () => {
    const pct = (s: number) => `${Math.round(s * 100)} % av nyttolasten (${sv(s)} P)`;
    expect(t).toContain(`EN 12642 XL med en hållfasthet som motsvarar ${pct(WALL_STRENGTH.XL.side.s)}`);
    expect(t).toContain(`EN 12642 L med en hållfasthet som motsvarar ${pct(WALL_STRENGTH.L.side.s)}`);
    expect(t).toContain(`EN 12642 XL med en hållfasthet som motsvarar ${pct(WALL_STRENGTH.XL.front.s)}`);
    expect(t).toContain(`EN 12642 L med en hållfasthet som motsvarar ${pct(WALL_STRENGTH.L.front.s)}, maximalt 5 000 daN`);
    expect(WALL_STRENGTH.L.front.cap_N).toBe(5000 * 10);
    expect(t).toContain(`EN 12642 XL med en hållfasthet som motsvarar ${pct(WALL_STRENGTH.XL.rear.s)}`);
    expect(t).toContain(`EN 12642 L med en hållfasthet som motsvarar ${pct(WALL_STRENGTH.L.rear.s)}, maximalt 3 100 daN`);
    expect(WALL_STRENGTH.L.rear.cap_N).toBe(3100 * 10);
  });
  it('säkerhetsfaktorer och typiska bandvärden', () => {
    expect(t).toContain(`fs = ${sv(LASHING.fs.forward)} framåt och ${sv(LASHING.fs.left)} åt sidorna och bakåt`);
    expect(t).toContain(`fµ = ${sv(LASHING.fMu)}; säkerhetsfaktorn`);
    expect(t).toContain(`STF-värden mellan ${LASHING.typicalStf_daN[0]} och ${LASHING.typicalStf_daN[1]} daN`);
    expect(t).toContain(`LC-värden mellan 1 600 och 2 000 daN`);
  });
  it('avsnitt 6.3: kraftbalans för formsluten last och högsta pallvikt utan surrning', () => {
    expect(t).toContain('mt = (s * p * g)/(a – mg)');
    expect(t).toContain('mp = (s * p * g)/((a – μg) * N * k)');
    expect(t).toContain('Det lägsta värdet bland dessa uträkningar av t anger den säkra totalvikt som kan transporteras utan ytterligare lastsäkringsåtgärder.');
    expect(t).toContain('utföras två gånger, en gång för det övre lagret');
  });
  it('avsnitt 6.2.4 och 6.2.6: samverkan överfall + grimma (2,0 + 8,2 = 10,2 t) och dubbel tippkontroll (8,9 / 8,1 t)', () => {
    expect(t).toContain('Framåt: 2,0 + 8,2 = 10,2 ton.');
    expect(t).toContain('det lägsta värdet av 8,9 och 8,1 ton');
  });
});
