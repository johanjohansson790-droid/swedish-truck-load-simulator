/**
 * Bakåtkompatibel samlingsmodul (barrel) för 3D-modeller.
 * Implementeringen är uppdelad i fem fokuserade delmoduler:
 *  - `modelUtils.ts`    – Cache, mesh-/merge-hjälpare, däck/fälg-geometri och mått
 *  - `truckModel.ts`    – Lastbil, dragbil, bakgavellyft, viksida, plan 2, termovägg & axellabb
 *  - `trailerModels.ts` – Typsläp (centralaxel/fullsläp) och 1–3-ledade HCT-fordonståg
 *  - `cargoModels.ts`   – Lastpallar, IBC, rullande cylindrar, pallyftare och körbar truck
 *  - `yardModel.ts`     – Lastkaj och 160×100 m terminal-/övningsgård med InstancedMesh
 */
export * from './modelUtils';
export * from './truckModel';
export * from './trailerModels';
export * from './cargoModels';
export * from './yardModel';
