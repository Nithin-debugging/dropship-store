// Real CJ Dropshipping listings. Facts and costs were read from CJ's public listings on 2026-12-28.
// `cost` is the top of the listed range in cents; null means no price could be confirmed.
// `ship_guess` is only a placeholder. Admin > Products > "Get live data" replaces both,
// along with options, photos and stock, using CJ's API.
export const starters = [
  {
    pid: '1763402968205897728',
    slug: 'magnetic-cable-clip-under-desk-cable-management-adjustable-cord-holder-wire-organizer-and-cable-management-wire-keeper', sku: 'CJYD197888505EV', title: 'Magnetic Cable Clips', category: 'Cables', art: 'cable-clips', cost: 160, ship_guess: 300, price: 1499,
    options: ['6 pack, White', '6 pack, Black'],
    tagline: 'Charging cables stay where you left them.',
    description: 'Stick a clip under or beside the desk and the cable stays within reach instead of sliding to the floor.\n\nThe clips go on with adhesive, so there are no nails or screws.',
    bullets: ['Pack of 6', 'ABS plastic', 'Holds up to 2 kg, according to the supplier', 'Adhesive mounting'],
  },
  {
    pid: 'DCB495CC-80F8-4ED9-B5BD-26E39B751776',
    slug: 'new-laptop-stand-multifunctional-folding-lift-portable-laptop-stand-monitor-increase-rack-aluminum-alloy-base', sku: 'CJJSBGBG00898', title: 'Folding Laptop Riser', category: 'Work surface', art: 'laptop-stand', cost: 1182, ship_guess: 1200, price: 4499,
    options: ['Black'],
    tagline: 'Lifts the screen and clears space underneath.',
    description: 'Raise a laptop or monitor off the desk and use the space below for a keyboard or notebook.\n\nThe stand folds down when you need the desk back.',
    bullets: ['28 x 28 x 2.55 cm', 'Metal and plastic', 'Holds up to 10 kg, according to the supplier', 'Weighs 970 g'],
  },
  {
    pid: '0C0F6EA8-08FD-4AFC-8EEC-60D8FFDB6346',
    slug: 'folding-lifting-desktop-notebook-tablet-computer-stand', title: 'Laptop and Tablet Stand', category: 'Work surface', art: 'tablet-stand', cost: 1122, ship_guess: 1000, price: 3999,
    options: ['Black', 'Silver'],
    tagline: 'One stand for the laptop by day and the tablet by night.',
    description: 'A desktop stand for a laptop or tablet. Its height adjusts, and it folds away after use.',
    bullets: ['For laptops and tablets', 'Adjustable height', 'Folds for storage', 'Black or silver'],
  },
  {
    pid: '1534358909467766784',
    slug: '14x24in-horizontal-medium-leather-waterproof-keyboard-pad', sku: 'CJJT149842501AZ', title: 'Wipe-Clean Desk Pad', category: 'Work surface', art: 'desk-mat', cost: 385, ship_guess: 500, price: 2199,
    options: ['White'],
    tagline: 'A smooth surface that shrugs off spilled coffee.',
    description: 'A pad for a keyboard and mouse, made from artificial leather that resists water and oil. The textured back helps it stay put.\n\nMeasurements can vary by 1 to 2 cm.',
    bullets: ['14 x 24 in (about 36 x 61 cm)', 'PVC artificial leather', 'Resists water and oil', 'Textured back'],
  },
  {
    pid: '1646726512265547776',
    slug: 'electronics-organizer-travel-cable-organizer-bag-waterproof-portable-digital-storage-bag-electronic-accessories-case-cable-charger-organizer-case-multifunctional-waterproof-storage-bag', sku: 'CJGJ1734054', title: 'Cable and Charger Travel Case', category: 'Cables', art: 'travel-case', cost: 1194, ship_guess: 600, price: 3999,
    options: ['Gray'],
    tagline: 'Your desk drawer of chargers, ready to travel.',
    description: 'Keep chargers, cables and small electronics together in one portable bag instead of loose in a backpack.',
    bullets: ['For cables, chargers and small accessories', 'Waterproof, according to the supplier', 'Gray'],
  },
  // No price could be confirmed for these two, so they start as drafts.
  {
    pid: 'A6C83246-4582-4C85-AEA9-D6F9375E4755',
    slug: 'velcro-cable-management', title: 'Hook-and-Loop Cable Tape', category: 'Cables', art: 'cable-tape', cost: null,
    options: ['Black', 'Grey'],
    tagline: 'Cut a length, wrap the cables, undo it when things change.',
    description: 'Reusable hook-and-loop tape for bundling the cables behind a desk.',
    bullets: ['Two lengths: 2 m or 5 m', 'Black or grey', 'Reusable'],
  },
  {
    pid: '1597062177482092544',
    slug: 'data-cable-fixed-line-manager-on-board-desktop', title: 'Desktop Cable Holder', category: 'Cables', art: 'cable-holder', cost: null,
    options: ['Black', 'White'],
    tagline: 'A parking space for every cable on the desk.',
    description: 'A small holder that sits on the desk and keeps cable ends in a row.',
    bullets: ['Two to eight slots', 'Black or white'],
  },
];
export const starterUrl = (pid) => {
  const s = starters.find((x) => x.pid === pid);
  return s ? `https://cjdropshipping.com/product/${s.slug}-p-${pid}.html` : null;
};
