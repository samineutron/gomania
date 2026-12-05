// Contrato público de mix-builder (modos, formatos, perfil y bolsa armada).
export type BagSizeId = '80g' | '500g' | '1kg' | '2kg' | '3kg';
export type MixProfile = 'dulce-acido' | 'salado' | 'libre';
export type BuilderMode = 'individual-80g' | 'mix-grande';

export interface MixFlavorDTO {
  productId: string;
  nombre: string;
  grams: number;
  imgCalcomania: string;
}

export interface BagTierDTO {
  id: BagSizeId;
  label: string;
  grams: number;
  priceClp: number;
  maxFlavors: number;
  bagStyle: 'doypack' | 'kraft';
}

export interface MixContextDTO {
  tier: BagTierDTO | null;
  profile: MixProfile | null;
  selectedIds: string[];
  gramsPerFlavor: number;
  /** Modo visual activo del armador: bolsitas rápidas de 80 g o mix grande (500 g–3 kg). */
  mode?: BuilderMode;
  /** Cantidades temporales por sabor en el modo rápido de bolsitas de 80 g (`productId -> cantidad`). */
  quickQuantities?: Record<string, number>;
}

export interface MixItemDTO {
  uid: string;
  tierId: BagSizeId;
  grams: number;
  priceClp: number;
  profile: MixProfile;
  flavors: MixFlavorDTO[];
}
