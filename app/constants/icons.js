// Tab bar
export const Icons = {
  // Tabs
  home: require('../assets/images/icons/003-home.png'),
  fields: require('../assets/images/icons/007-frame.png'),
  account: require('../assets/images/icons/i-user1.png'),
  notification: require('../assets/images/icons/088-notification-bell.png'),

  // Sensors
  temperature: require('../assets/images/icons/116-thermometer-3.png'),
  humidity: require('../assets/images/icons/107-humidity-2.png'),
  wind: require('../assets/images/icons/057-wind.png'),
  waterPressure: require('../assets/images/icons/valve8.png'),
  soilMoisture: require('../assets/images/icons/soil.png'),
  rain: require('../assets/images/icons/101-rain-3.png'),
  
  // Weather
  w1: require('../assets/images/icons/sun.png'),
  w2: require('../assets/images/icons/cloudy.png'),
  w3: require('../assets/images/icons/cloud3.png'),
  w4: require('../assets/images/icons/atmo1.png'),
  w5: require('../assets/images/icons/cloudy1.png'),
  w6: require('../assets/images/icons/rainy.png'),
  w7: require('../assets/images/icons/snowy.png'),
  w8: require('../assets/images/icons/storm.png'),
  w9: require('../assets/images/icons/thunder.png'),
  w10: require('../assets/images/icons/cloudy.png'),

  // Status
  ok: require('../assets/images/icons/check13.png'),
  warning: require('../assets/images/icons/warn1.png'),
  attn: require('../assets/images/icons/attn1.png'),
  danger: require('../assets/images/icons/warn_2.png'),
  stopped: require('../assets/images/icons/093-pause.png'),
  offline: require('../assets/images/icons/offline1.png'),

  // Crops
  wheat: require('../assets/images/icons/032-wheat.png'),
  cotton: require('../assets/images/icons/030-cotton-3.png'),
  corn: require('../assets/images/icons/034-corn.png'),
  watermelon: require('../assets/images/icons/036-watermelon.png'),
  melon: require('../assets/images/icons/039-melon-1.png'),
  barley: require('../assets/images/icons/049-barley.png'),
  seed: require('../assets/images/icons/072-seeding-1.png'),

  // Irrigation
  water: require('../assets/images/icons/i-water2.png'),
  waterGun: require('../assets/images/icons/064-water-gun-1.png'),
  drip: require('../assets/images/icons/019-drop.png'),
  noIrrigation: require('../assets/images/icons/069-water.png'),

  // Buttons
  edit: require('../assets/images/icons/edit3.png'),
  add: require('../assets/images/icons/i-plus2.png'),
  config: require('../assets/images/icons/i-cog1.png'),
  back: require('../assets/images/icons/i-left.png'),
  up: require('../assets/images/icons/up3.png'),
  down: require('../assets/images/icons/down3.png'),

  // General
  logo: require('../assets/images/icons/logo8.png'),
  calendar: require('../assets/images/icons/092-clock-1.png'),
  clock: require('../assets/images/icons/091-clock.png'),
  grid: require('../assets/images/icons/energy.png'),
  config: require('../assets/images/icons/i-cog1.png'),
  back: require('../assets/images/icons/i-left.png'),
  arrow_right: require('../assets/images/icons/arrow-right.png'),
  right: require('../assets/images/icons/i-right.png'),
  network: require('../assets/images/icons/019-branch.png'),
  station: require('../assets/images/icons/grid3.png'),
  close: require('../assets/images/icons/x1.png'),
  cancel: require('../assets/images/icons/cancel.png'),
  field: require('../assets/images/icons/078-grass.png'),
  rent: require('../assets/images/icons/shuffle.png'),
  own: require('../assets/images/icons/contract.png'),
  size: require('../assets/images/icons/007-frame.png'),
  downRight: require('../assets/images/icons/down-right.png'),
  bookmark: require('../assets/images/icons/073-bookmark.png')
};

// Map crop type strings to icons
export function getCropIcon(cropType) {
  const map = {
    'wheat': Icons.wheat,
    'cotton': Icons.cotton,
    'corn': Icons.corn,
    'watermelon': Icons.watermelon,
    'melon': Icons.melon,
    'barley': Icons.barley,
  };
  return map[cropType?.toLowerCase()] ?? Icons.fields;
}

// Map irrigation type strings to icons
export function getIrrigationIcon(irrigationType) {
  const map = {
    'water_gun': Icons.waterGun,
    'drip': Icons.drip,
    'none': Icons.noIrrigation,
  };
  return map[irrigationType] ?? Icons.noIrrigation;
}