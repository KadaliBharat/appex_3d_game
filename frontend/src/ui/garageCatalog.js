import { SPORTS_CARS } from '../vehicles/carSpecs.js';

/**
 * UI display metadata for the responsive GT3 garage/car selector.
 * Keeps physics carSpecs.js untouched while exposing full unclipped names,
 * manufacturer/team identity, and studio 3D thumbnail paths.
 */
const GARAGE_META_BY_ID = Object.freeze({
  'bmw-m4-gt3': Object.freeze({
    fullName: 'BMW M4 GT3',
    manufacturer: 'BMW',
    teamLabel: 'M Motorsport · FR I6',
    drivetrain: 'FR · I6 Turbo',
    thumbnail: './images/cars/bmw-m4-gt3.jpg',
    accent: '#2563eb',
  }),
  'ferrari-296-gt3': Object.freeze({
    fullName: 'Ferrari 296 GT3',
    manufacturer: 'Ferrari',
    teamLabel: 'Scuderia · MR TTV6',
    drivetrain: 'MR · Twin-Turbo V6',
    thumbnail: './images/cars/ferrari-296-gt3.jpg',
    accent: '#e11d28',
  }),
  'lamborghini-huracan-gt3': Object.freeze({
    fullName: 'Lamborghini Huracan GT3',
    manufacturer: 'Lamborghini',
    teamLabel: 'Squadra Corse · MR V10',
    drivetrain: 'MR · NA V10',
    thumbnail: './images/cars/lamborghini-huracan-gt3.jpg',
    accent: '#22c55e',
  }),
  'mercedes-amg-gt3': Object.freeze({
    fullName: 'Mercedes-AMG GT3',
    manufacturer: 'Mercedes-AMG',
    teamLabel: 'Affalterbach · FM V8',
    drivetrain: 'FM · NA V8',
    thumbnail: './images/cars/mercedes-amg-gt3.jpg',
    accent: '#14b8a6',
  }),
  'bentley-continental-gt3': Object.freeze({
    fullName: 'Bentley Continental GT3',
    manufacturer: 'Bentley',
    teamLabel: 'M-Sport Endurance · FR TTV8',
    drivetrain: 'FR · Twin-Turbo V8',
    thumbnail: './images/cars/bentley-continental-gt3.jpg',
    accent: '#10b981',
  }),
  'ford-mustang-gt3': Object.freeze({
    fullName: 'Ford Mustang GT3',
    manufacturer: 'Ford',
    teamLabel: 'Multimatic · FR V8',
    drivetrain: 'FR · NA V8',
    thumbnail: './images/cars/ford-mustang-gt3.jpg',
    accent: '#2563eb',
  }),
  'porsche-911-gt3-r': Object.freeze({
    fullName: 'Porsche 911 GT3 R',
    manufacturer: 'Porsche',
    teamLabel: 'Manthey · RR Flat-6',
    drivetrain: 'RR · NA Flat-6',
    thumbnail: './images/cars/porsche-911-gt3-r.jpg',
    accent: '#eab308',
  }),
});

export function getGarageCarMeta(carId) {
  const spec = SPORTS_CARS.find((c) => c.id === carId) || SPORTS_CARS[0];
  const meta = GARAGE_META_BY_ID[spec.id];
  if (meta) return meta;
  return {
    fullName: spec.name,
    manufacturer: spec.name.split(' ')[0] || 'GT3',
    teamLabel: spec.classLabel,
    drivetrain: spec.classLabel,
    thumbnail: `./images/cars/${spec.id}.jpg`,
    accent: '#ef4444',
  };
}

export function getGarageCarIndex(carId) {
  const idx = SPORTS_CARS.findIndex((c) => c.id === carId);
  return idx >= 0 ? idx : 0;
}

export function getAdjacentCarId(carId, delta = 1) {
  const len = SPORTS_CARS.length;
  if (len === 0) return carId;
  const idx = getGarageCarIndex(carId);
  const next = (idx + delta + len * 10) % len;
  return SPORTS_CARS[next].id;
}
