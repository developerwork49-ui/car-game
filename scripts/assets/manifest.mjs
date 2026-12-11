// Every third-party asset used by Solace Bay, with its source and licence.
// All entries are CC0 1.0 (public domain dedication). Licences were checked
// on each model's Poly Pizza page ("Licence": "CC0 1.0") and on Poly Haven
// (all Poly Haven assets are CC0).
//
// fetch-assets.mjs downloads these into assets/raw/, records SHA-256 in
// assets/lock.json, and build-assets.mjs turns them into runtime assets.

const PP = (uuid, pid, title, creator, extra = {}) => ({
  source: 'Poly Pizza', creator, licence: 'CC0 1.0', title,
  page: `https://poly.pizza/m/${pid}`,
  url: `https://static.poly.pizza/${uuid}.glb`,
  ...extra,
});

// ---- Vehicles (Quaternius "Cars" + city vehicles, CC0) --------------------
// `car` = which game vehicle id uses it; traffic picks from all with traffic:true.
export const VEHICLES = [
  { id: 'sedan_a', ...PP('59a67a6c-490e-472e-bae6-5a4d2541f1c7', 'Cz6yDaUcM9', 'Car', 'Quaternius'), car: 'marlin', traffic: true },
  { id: 'sedan_b', ...PP('d35173c8-6078-4367-8f87-b1f2599f0bb7', 'unqqkULtRU', 'Car', 'Quaternius'), car: 'pip', traffic: true },
  { id: 'sports_a', ...PP('34db1344-31cc-49ac-bc46-c055f68e39ca', '1mkmFkAz5v', 'Sports Car', 'Quaternius'), car: 'apex', traffic: true },
  { id: 'sports_b', ...PP('e6410e19-a88f-4158-bc91-c19fccf85028', 'OyqKvX9xNh', 'Sports Car', 'Quaternius'), car: 'vesper', traffic: true },
  { id: 'sports_c', ...PP('1847cc66-801a-42fd-9a87-47e86c7a5435', 'Gzj704DXdr', 'Sports Car', 'Quaternius'), car: 'bruiser', traffic: true },
  { id: 'suv', ...PP('e5fbf2ee-5c9e-47d5-8ab6-80cacd463baa', 'xsMtZhBkxL', 'SUV', 'Quaternius'), car: 'volt', traffic: true },
  { id: 'pickup', ...PP('4e925a01-dbb8-4aab-848b-221306b835ea', 'qn4grQgHm8', 'Pickup Truck', 'Quaternius'), car: 'ridgeback', traffic: true },
  { id: 'taxi', ...PP('3622a7bf-f213-44c8-8949-c1bdd1e961a9', 'x43lOScTpN', 'Taxi', 'Quaternius'), traffic: true, fixedPaint: true },
  { id: 'police', ...PP('179e43ce-b9e0-40cf-8b99-641693d3207e', 'BwwnUrWGmV', 'Police Car', 'Quaternius'), car: 'interceptor', traffic: true, fixedPaint: true },
  { id: 'truck', ...PP('f4b28921-b45e-4653-b54c-c3976e4ea0fe', 'cXw6oiFtZ8', 'Truck', 'Quaternius'), traffic: true, fixedPaint: true },
  // 1.2 garage additions (player cars only, not in traffic).
  { id: 'sports_armored', ...PP('5103fd5d-627e-4bc2-af6b-f5ac4c5a2a5a', 'bG0hEKshdv', 'Sports Car Armored', 'Quaternius'), car: 'havoc' },
  { id: 'pickup_armored', ...PP('cc992b7f-3e7f-474e-8e45-f80b72010669', 'RUwMItmU4B', 'Pickup Truck Armored', 'Quaternius'), car: 'raider' },
];

// ---- Buildings (Kenney City Kit + Suburban, Quaternius, CC0) ----------------
const K = (uuid, pid, title, kind) => ({ ...PP(uuid, pid, title, 'Kenney'), kind });
export const BUILDINGS = [
  K('88aa1d19-c80f-41df-be3b-7ec782e3f50c', 'sObKC8Mio2', 'Low Building', 'tower'),
  K('aead65dc-b59f-4bfa-8acb-fe4e052806ee', '7JLALjYTYz', 'Low Wide', 'tower'),
  K('11f09e73-8df5-4ad8-b721-ff1315948a5e', 'JTsKOSB23Y', 'Skyscraper', 'tower'),
  K('8d947705-c4d0-49c6-839c-965572f0474b', '4RoPd9BkSx', 'Low Building', 'tower'),
  K('02916bb9-adc1-477f-b95c-e3e11bc4a57e', 'BscTSjaMQ0', 'Low Building', 'tower'),
  K('e0723523-ab55-4646-9417-5c83cf10db6e', 'XsFOzw8E5N', 'Low Building', 'tower'),
  K('89d8cf0d-3aa3-4052-acbf-d9fc7de438dc', 'zfjlejAxB7', 'Low Building', 'tower'),
  K('d1d5aafc-21b1-409e-84fc-50ce5c4c2466', '9fEKMpTsAi', 'Low Building', 'tower'),
  K('515a241c-95c3-4d36-a603-7fa1b127590f', 'AXFdNPAEc9', 'Low Building', 'tower'),
  K('4924b8ec-3b92-4aa2-9f98-76f3f36fc390', 'DKgknsHjmr', 'Low Wide', 'tower'),
  K('b1ec1982-9e4c-4a00-a36e-7506b5fa4eae', 'BwEXdOoUSO', 'Skyscraper', 'tower'),
  K('ed22fd79-23e8-43cb-bf97-cc88fdd70ef0', 'jIRx0AhYOR', 'Skyscraper', 'tower'),
  K('ae25e8bd-e0f7-4831-accd-190ae8ce6439', 'PsPe0MzK0E', 'Skyscraper', 'tower'),
  K('92a35160-2c00-4ebe-a3cb-3aaa71b5f2c8', 't9j9Lof5ul', 'Small Building', 'midrise'),
  K('213b61ad-a190-45de-a8ca-ed9fafe06a4f', 'dYEbYdPfJr', 'Low Building', 'tower'),
  K('66377e38-fc51-4d73-bb6d-78de560eea0e', 'oB0Q00PidU', 'Small Building', 'midrise'),
  K('d794b381-37e9-4806-b6b9-a361d2afe083', 'tuieC1Pj0a', 'Low Building', 'tower'),
  K('e01ef247-254e-42d9-a53c-066b17464dfd', 'QjL4Fo9dU9', 'Small Building', 'midrise'),
  K('f4c666dd-3a9a-41a2-b871-e8ffbcc58f34', 'yLvnMqC9ZG', 'Small Building', 'midrise'),
  K('23f5c878-1de4-4816-b227-9fc79adb6216', 'gyjF60t7CG', 'Small Building', 'midrise'),
  K('33f4df33-3385-452c-8f8a-d82cd8f02842', 'yKo7F36Qk2', 'Large Building', 'midrise'),
  K('2bd81cbf-3d1b-4b64-935a-bc8f42896c16', 'XST1j6kYsL', 'Skyscraper', 'tower'),
  K('34456f16-ff25-48e5-94c1-739df28e1811', 'sxXonOmtct', 'Large Building', 'midrise'),
  K('71ba3a39-2aab-44e8-92f2-99bf5d0ba4f7', 'obYD8hWLTZ', 'Skyscraper', 'tower'),
  K('011e7321-3404-4d66-b759-39b0349ceb80', 'Rq572hdKEz', 'Small Building', 'midrise'),
  K('42d46eba-bac3-4183-a5c9-e99b95462f24', 'JgGLJH2iXj', 'Large Building', 'midrise'),
  K('238cf4fb-49b4-4c96-b29e-fee1e69f28f9', '3IhrYZp6tP', 'Large Building', 'midrise'),
  K('f8a96f05-6835-411a-a98c-a9cd3d96951b', '1bt4yYKmuK', 'Large Building', 'midrise'),
  K('28951518-5003-4c49-a2f5-75bbb8295681', 'h7Jaq7bqMq', 'Large Building', 'midrise'),
  K('b946d1a0-babe-4249-9964-5c3368f706d5', 'ppwtREejXg', 'Large Building', 'midrise'),
  K('b857e7fa-6667-4d12-b31a-1800ea016f1d', 'gAIES4rNfE', 'House', 'house'),
  K('df9a3342-a048-4ba7-8d35-e308209b7172', 'md92wqkDqS', 'Two story house', 'house'),
  K('2fabc227-a674-4e19-848f-259d8523678b', 'hmXhiLDf8D', 'Two story house', 'house'),
  K('fd2e4c0d-5d70-4d75-80fa-559e9d6d5d2c', 'htvFgnVP4d', 'Two story house', 'house'),
  K('ba439ba2-e8e8-4c44-b546-d3e06ea2c793', '9N6ROCbmO1', 'Two story house', 'house'),
  K('b2dea819-c4b8-4304-9453-1f1d243f0817', 'sGgL4Nt7I7', 'Two story house', 'house'),
  K('bcfd40c4-1822-40ae-beef-efccb0a1cd46', 'QsF9E0PqyN', 'Two story house', 'house'),
  K('81ce2988-6651-473c-bc27-b826c4cfcc07', '7VSVwAg2T3', 'House', 'house'),
  { ...PP('6c49f4dd-c032-4e50-b257-68bbe01bcf16', 'AVCS8jUd2l', 'Big Building', 'Quaternius'), kind: 'midrise' },
].map((b, i) => ({ id: `bld_${String(i).padStart(2, '0')}`, ...b }));

// ---- Vegetation & street props (Quaternius, CC0) ---------------------------
export const PROPS = [
  { id: 'palms', ...PP('88fb0209-5e1e-4cb0-9d11-112e6140ab13', 'VYslw9DEi6', 'Palm Trees', 'Quaternius'), kind: 'tree' },
  { id: 'trees', ...PP('53a83125-e16a-4024-b8f6-1e72679c7ddf', 'etFGNvsiFv', 'Trees', 'Quaternius'), kind: 'tree' },
  { id: 'maples', ...PP('cdfcf39f-f8c7-44a6-bb3f-82afe42fc141', 'iGFtQd0PJO', 'Maple Trees', 'Quaternius'), kind: 'tree' },
  { id: 'birches', ...PP('457b2397-4bfb-41c4-862d-82d1592b2a5f', 'R7qMWzb7nk', 'Birch Trees', 'Quaternius'), kind: 'tree' },
  { id: 'pines', ...PP('42a2a958-040d-4ce3-bae5-2332c1282cb5', 'w8ZaiYjK8C', 'Pine Trees', 'Quaternius'), kind: 'tree' },
  { id: 'bushes', ...PP('11bcb3a1-5901-402c-9863-75988b9e21d8', 'J2h3HrO356', 'Bushes', 'Quaternius'), kind: 'plant' },
  { id: 'flower_bushes', ...PP('029d08a8-f7de-47ab-b00f-34970698ce21', '1X06RgvSr6', 'Flower Bushes', 'Quaternius'), kind: 'plant' },
  { id: 'rocks', ...PP('01671e28-0504-4db1-a5d5-af71ce0a6a1e', 'gYhoEOKItJ', 'Rocks', 'Quaternius'), kind: 'plant' },
  { id: 'street_light', ...PP('9a8aac3e-d1ee-4860-b294-edca62ef50be', 'nFwrlcLvM5', 'Street Light', 'Quaternius'), kind: 'prop' },
  { id: 'traffic_light', ...PP('2e26dee7-d625-41d1-9eb4-2e8d7fb80c88', 'lg9AKWejnF', 'Traffic Light', 'Quaternius'), kind: 'prop' },
  { id: 'bench', ...PP('1361c268-20f7-4e73-a931-ce434c6b503e', 'jLxjFxFRpw', 'Bench', 'Quaternius'), kind: 'prop' },
  { id: 'dumpster', ...PP('235d0807-40d1-4dcc-9bc1-a9115826c546', 'PKsbolkZSr', 'Dumpster', 'Quaternius'), kind: 'prop' },
  { id: 'trash_container', ...PP('7a758c7f-e09a-4dff-9812-1a2b228ec878', 'IvvdNqXmAW', 'Trash Container Open', 'Quaternius'), kind: 'prop' },
  { id: 'barrier', ...PP('8b30a401-db60-4168-8eaf-43f097bb5470', 'wCUxgt2jSP', 'Barrier Single', 'Quaternius'), kind: 'prop' },
  { id: 'fence', ...PP('744ea5de-11bc-492f-9c2f-31c490ed0fc5', 'Wbz6joYBJG', 'Fence Long', 'Quaternius'), kind: 'prop' },
  { id: 'metal_fence', ...PP('94d06743-b682-4a86-9bba-499c351282b7', 'qWKhREFj7H', 'Metal Fence', 'Quaternius'), kind: 'prop' },
  { id: 'trash_bags', ...PP('e23345aa-86e8-44d0-bfe0-d124f8e68741', 'eitNk4I4R1', 'Trash Bags', 'Quaternius'), kind: 'prop' },
  { id: 'boxes', ...PP('bc840809-78e7-4111-bd38-73151ee20c4a', 'bs6ikOeTrR', 'Cardboard Boxes', 'Quaternius'), kind: 'prop' },
  { id: 'barrel', ...PP('1f4a7592-6157-4726-8159-49842c361f11', 'MraIiFnpAY', 'Barrel', 'Quaternius'), kind: 'prop' },
];

// ---- Poly Haven HDRI skies (CC0) -------------------------------------------
// The "qwantani" series is one location shot through a whole day, so blends
// between times of day stay consistent. `t` = hour of day it represents.
const PH_HDRI = (id, t, extra = {}) => ({
  id, source: 'Poly Haven', creator: 'Poly Haven (Greg Zaal / Jarod Guest)', licence: 'CC0 1.0',
  page: `https://polyhaven.com/a/${id}`, polyhaven: id, res: '4k', t, ...extra,
});
export const HDRIS = [
  PH_HDRI('qwantani_dawn_puresky', 5.6),
  PH_HDRI('qwantani_morning_puresky', 8),
  PH_HDRI('qwantani_noon_puresky', 12.5),
  PH_HDRI('qwantani_late_afternoon_puresky', 16.5),
  PH_HDRI('qwantani_sunset_puresky', 18.6),
  PH_HDRI('qwantani_dusk_2_puresky', 19.6),
  PH_HDRI('qwantani_night_puresky', 23),
  PH_HDRI('kloofendal_overcast_puresky', -1, { weather: 'overcast' }),
];

// ---- Poly Haven PBR surface sets (CC0) -------------------------------------
// `size` = real-world metres covered by one texture tile.
const PH_TEX = (role, id, size) => ({
  id: role, source: 'Poly Haven', licence: 'CC0 1.0', page: `https://polyhaven.com/a/${id}`,
  polyhaven: id, size, maps: ['Diffuse', 'nor_gl', 'arm'],
});
export const SURFACES = [
  PH_TEX('asphalt', 'asphalt_02', 4),
  PH_TEX('sidewalk', 'large_grey_tiles', 2.5),
  PH_TEX('concrete', 'concrete_floor_02', 3),
  PH_TEX('sand', 'coast_sand_01', 5),
  PH_TEX('grass', 'leafy_grass', 3),
  PH_TEX('plaster_beige', 'beige_wall_001', 3),
  PH_TEX('plaster_white', 'white_plaster_02', 3),
  PH_TEX('plaster_grey', 'painted_plaster_wall', 3),
  PH_TEX('brick', 'red_brick_03', 2.5),
  PH_TEX('facade_tiles', 'rectangular_facade_tiles', 4),
  PH_TEX('concrete_wall', 'concrete_wall_007', 3),
  PH_TEX('corrugated', 'corrugated_iron', 3),
  PH_TEX('roof_tiles', 'roof_09', 3),
  PH_TEX('roof_grey', 'grey_roof_01', 3),
];

export const ALL = [...VEHICLES, ...BUILDINGS, ...PROPS, ...HDRIS, ...SURFACES];
