import type { PartialDictionary } from '../dictionary';

export default {
  title: 'Downloads',
  description:
    'Laden Sie Macro für Ihren Computer und Ihr Smartphone herunter.',
  descriptionInDesktopApp: 'Laden Sie Macro für Ihr Smartphone herunter.',
  desktopTitle: 'Desktop-App (Alpha)',
  desktopDownload: 'Macro Alpha herunterladen',
  macosRequirement:
    'Erfordert macOS 14 (Sonoma) oder neuer auf einem Mac mit Apple-Chip.',
  macosIntelRequirement:
    'Erfordert macOS 14 (Sonoma) oder neuer auf einem Mac mit Intel-Prozessor.',
  macosAnyChipRequirement: 'Erfordert macOS 14 (Sonoma) oder neuer.',
  macChipHint:
    'Nicht sicher? Unter Apple-Menü → Über diesen Mac sehen Sie Ihren Chip.',
  linuxRequirement: 'Als AppImage für 64-Bit-Linux.',
  desktopPlatforms: 'Verfügbar für macOS und Linux.',
  downloadForMacos: 'Für macOS herunterladen',
  downloadForAppleSilicon: 'Für Apple-Chip herunterladen',
  downloadForIntelMac: 'Für Intel herunterladen',
  downloadForMacAppleSilicon: 'Für Mac (Apple-Chip) herunterladen',
  downloadForMacIntel: 'Für Mac (Intel) herunterladen',
  downloadForLinux: 'Für Linux herunterladen',
  mobileTitle: 'Mobile App',
  scanDescription:
    'Scannen Sie den Code, um Macro auf Ihr Smartphone zu laden.',
  phone: 'Smartphone',
  appStorePrompt: 'Macro im App Store laden',
  googlePlayPrompt: 'Macro bei Google Play herunterladen',
  copyLink: 'Link kopieren',
  copyStoreLink: 'Link zu {{store}} kopieren',
} satisfies NonNullable<PartialDictionary['settingsDownloads']>;
