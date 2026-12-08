import {
  AlertTriangle, Archive, Bath, BedDouble, Box, Building, Car, ClipboardCheck, DoorOpen, FileCheck2, Flame, Gauge, HandHelping, Home, KeyRound,
  Lamp, MessageSquare, PackageX, Refrigerator, Settings, Shield, Sofa, Sun, Tag, Toilet, UtensilsCrossed, WashingMachine, Wrench, Hammer, Eye, FileWarning, Droplets, Armchair, StickyNote, ListTodo, Paintbrush, Info, HardHat, ChefHat, Warehouse, MoveHorizontal, type LucideIcon,
} from 'lucide-react';

const MAP: Record<string, LucideIcon> = {
  'door-open': DoorOpen, sofa: Sofa, utensils: UtensilsCrossed, 'utensils-crossed': UtensilsCrossed, kitchen: Refrigerator, refrigerator: Refrigerator, bed: BedDouble, 'bed-double': BedDouble,
  shield: Shield, bath: Bath, shower: Droplets, toilet: Toilet, 'washing-machine': WashingMachine, sun: Sun, archive: Archive, box: Box, car: Car, settings: Settings,
  building: Building, home: Home, flame: Flame, lamp: Lamp, 'alert-triangle': AlertTriangle, 'hand-helping': HandHelping, 'package-x': PackageX, wrench: Wrench, hammer: Hammer,
  'clipboard-check': ClipboardCheck, eye: Eye, armchair: Armchair, gauge: Gauge, key: KeyRound, 'key-round': KeyRound, 'file-check': FileCheck2, 'file-check-2': FileCheck2,
  'file-warning': FileWarning, 'list-todo': ListTodo, paintbrush: Paintbrush, info: Info, 'hard-hat': HardHat, 'chef-hat': ChefHat, warehouse: Warehouse, 'move-horizontal': MoveHorizontal, 'message-square': MessageSquare, 'sticky-note': StickyNote, tag: Tag, droplets: Droplets,
};
export const iconOf = (name?: string, fallback: LucideIcon = Home): LucideIcon => (name && MAP[name]) || fallback;
