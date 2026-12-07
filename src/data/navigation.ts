export type NavItem = {
  /** Section id (for in-page anchors) or route slug. */
  id: string;
  label: string;
  /** Two-digit index shown in the mobile menu. */
  index: string;
  /** Optional external or route href. When set, the item uses this href directly. */
  href?: string;
};

/** Single source of truth for primary navigation (desktop + mobile). */
export const navigation: NavItem[] = [
  { id: 'about', label: 'Approach', index: '01' },
  { id: 'work', label: 'Works', index: '02' },
  { id: 'expertise', label: 'Capabilities', index: '03' },
  { id: 'experience', label: 'Experience', index: '04' },
  { id: 'principles', label: 'Principles', index: '05' },
  { id: 'contact', label: 'Contact', index: '06' },
];