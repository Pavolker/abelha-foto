export interface TerritoryZone {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export const TERRITORY_MAP_IMAGE = './territory-zones.jpg';

export const TERRITORY_ZONES: readonly TerritoryZone[] = [
  { id: 'zona-1', name: 'Zona 1', description: 'Área arborizada à esquerda da casa principal' },
  { id: 'zona-2', name: 'Zona 2', description: 'Vegetação densa na borda inferior esquerda' },
  { id: 'zona-3', name: 'Zona 3', description: 'Borda da mata à direita do gramado' },
  { id: 'zona-4', name: 'Zona 4', description: 'Interior da mata no quadrante superior direito' },
  { id: 'zona-5', name: 'Zona 5', description: 'Lateral direita da casa principal' },
];

const zoneById = new Map(TERRITORY_ZONES.map(zone => [zone.id, zone]));

export function findZone(id: string | null | undefined): TerritoryZone | undefined {
  return id ? zoneById.get(id) : undefined;
}
