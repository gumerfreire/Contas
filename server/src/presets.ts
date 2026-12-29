import { randomUUID } from 'node:crypto';
import { nextSeq, type DB } from './db.js';

export interface PresetCategory {
  name: string;
  subcategories: string[];
}

/** Default Spanish catalog seeded when the household is created. Everything is editable later. */
export const PRESET_CATEGORIES: PresetCategory[] = [
  {
    name: 'Alimentación',
    subcategories: ['Supermercado', 'Panadería', 'Restaurantes', 'Cafeterías', 'Comida a domicilio'],
  },
  {
    name: 'Vivienda',
    subcategories: ['Alquiler / Hipoteca', 'Luz', 'Agua', 'Gas', 'Internet', 'Comunidad', 'Mantenimiento'],
  },
  {
    name: 'Transporte',
    subcategories: ['Combustible', 'Transporte público', 'Taxis', 'Parking', 'Mantenimiento'],
  },
  {
    name: 'Salud',
    subcategories: ['Farmacia', 'Médico', 'Dentista', 'Seguros'],
  },
  {
    name: 'Ocio',
    subcategories: ['Cine y espectáculos', 'Streaming', 'Viajes', 'Hobbies'],
  },
  {
    name: 'Hogar',
    subcategories: ['Muebles', 'Limpieza', 'Menaje', 'Bricolaje'],
  },
  {
    name: 'Ropa',
    subcategories: ['Ropa', 'Calzado', 'Accesorios'],
  },
  {
    name: 'Educación',
    subcategories: ['Cursos', 'Libros', 'Material escolar'],
  },
  {
    name: 'Cuidado personal',
    subcategories: ['Peluquería', 'Cosmética', 'Gimnasio'],
  },
  {
    name: 'Otros',
    subcategories: ['Regalos', 'Donaciones', 'Imprevistos'],
  },
];

export const PRESET_WALLETS: string[] = ['Efectivo', 'Cuenta bancaria', 'Tarjeta'];

/** Inserts the default categories, subcategories and wallets. Must run inside a transaction. */
export function seedPresets(db: DB, now: string): void {
  const insertCategory = db.prepare(
    'INSERT INTO categories (id, name, sort_order, archived_at, created_at, updated_at, seq) VALUES (?, ?, ?, NULL, ?, ?, ?)',
  );
  const insertSubcategory = db.prepare(
    'INSERT INTO subcategories (id, category_id, name, sort_order, archived_at, created_at, updated_at, seq) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)',
  );
  const insertWallet = db.prepare(
    'INSERT INTO wallets (id, name, sort_order, archived_at, created_at, updated_at, seq) VALUES (?, ?, ?, NULL, ?, ?, ?)',
  );

  PRESET_CATEGORIES.forEach((category, categoryIndex) => {
    const categoryId = randomUUID();
    insertCategory.run(categoryId, category.name, categoryIndex, now, now, nextSeq(db));
    category.subcategories.forEach((subcategory, subIndex) => {
      insertSubcategory.run(randomUUID(), categoryId, subcategory, subIndex, now, now, nextSeq(db));
    });
  });

  PRESET_WALLETS.forEach((wallet, index) => {
    insertWallet.run(randomUUID(), wallet, index, now, now, nextSeq(db));
  });
}
