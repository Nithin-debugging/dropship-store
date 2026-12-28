import { loadConfig } from './config.js';
import { openDb, insertProduct } from './db.js';

export const samples = [
  ['Cable Tray for Under the Desk', 'Gets the power strip and its cables off the floor.', 'Cables', 'cable-tray', 620, 480, [['White', 2999], ['Black', 2999]], ['Mounts under the desktop', 'Holds a power strip and adapters', 'Open sides let heat out']],
  ['Laptop Stand', 'Lifts the screen toward eye level and clears space below.', 'Work surface', 'laptop-stand', 890, 520, [['Silver', 3899], ['Grey', 3899]], ['Folds flat', 'Open frame for airflow', 'Room for a keyboard underneath']],
  ['Monitor Light Bar', 'Lights the desk without taking up any of it.', 'Light', 'light-bar', 1240, 450, [['Standard', 4599]], ['Sits on top of the monitor', 'Powered by USB', 'Adjustable warmth and brightness']],
  ['Felt Desk Mat', 'One soft surface for keyboard, mouse and elbows.', 'Work surface', 'desk-mat', 540, 390, [['Medium', 2499], ['Large', 3199]], ['Stops keyboards sliding', 'Rolls up for storage', 'Two sizes']],
  ['Magnetic Cable Clips, Set of 6', 'Charging cables stay where you left them.', 'Cables', 'cable-clips', 210, 280, [['Standard', 1499]], ['Sticks to wood, glass or metal', 'Six clips per set', 'Fits most phone and laptop cables']],
  ['Headphone Hook', 'Uses the edge of the desk, not the top.', 'Storage', 'headphone-hook', 260, 300, [['Standard', 1599]], ['Fixes under the desk edge', 'Swings away when empty', 'Wide rest for the headband']],
  ['Stacking Drawer Box', 'A small drawer for the things that end up everywhere.', 'Storage', 'drawer-box', 780, 640, [['One drawer', 2799], ['Two drawers', 3899]], ['Stacks to any height', 'Fits pens, cards and cables', 'Non-slip feet']],
  ['Pegboard Panel', 'Turns the wall behind the desk into storage.', 'Storage', 'pegboard', 1120, 720, [['Standard', 4499]], ['Comes with hooks and a shelf', 'Mounts on the wall', 'Panels can be joined together']],
];
export function seed(db) {
  for (const [title, tagline, category, art, cost, ship_cost, variants, bullets] of samples) {
    insertProduct(db, { title, tagline, category, bullets, images: [`/art/${art}.svg`], ship_cost, active: true, sample: true,
      description: 'This is a sample product. It shows how the shop looks and is not for sale. Replace it with a product from your supplier.',
      variants: variants.map(([name, price]) => ({ name, price, cost })) });
  }
}
if (import.meta.filename === process.argv[1]) {
  const db = openDb(loadConfig().dbPath);
  if (db.get('SELECT 1 FROM products')) console.log('The shop already has products, so nothing was added.');
  else { seed(db); console.log(`Added ${samples.length} sample products.`); }
}
