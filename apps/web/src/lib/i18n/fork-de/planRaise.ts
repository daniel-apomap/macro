import type { PartialDictionary } from '../dictionary';

export default {
  seatTitle: '{{name}} auf {{plan}} umstellen?',
  seatTitleSelf: 'Ihren Platz auf {{plan}} umstellen?',
  seatNow:
    '{{name}} wechselt jetzt von {{from}} zu {{plan}}. Die Karte des Teams wird heute mit der Differenz belastet, anteilig für den Rest dieses Abrechnungszeitraums.',
  seatNowSelf:
    'Ihr Platz wechselt jetzt von {{from}} zu {{plan}}. Die Karte des Teams wird heute mit der Differenz belastet, anteilig für den Rest dieses Abrechnungszeitraums.',
  renewalPrice:
    'Ab der nächsten Verlängerung am {{date}} kostet der Platz {{price}}.',
  renewalPriceUndated:
    'Ab der nächsten Verlängerung kostet der Platz {{price}}.',
  seatBackDown:
    'Eine spätere Herabstufung des Platzes wird zur Verlängerung wirksam und nicht erstattet.',
  seatConfirm: 'Auf {{plan}} umstellen',
  trialTitle: 'Damit endet die kostenlose Testphase des Teams',
  trialSeat:
    '{{name}} wäre der erste Platz des Teams oberhalb von Pro, wodurch die kostenlose Testphase jetzt endet. Die Karte des Teams wird heute für jeden Platz mit dem vollen Preis belastet, und der Abrechnungszeitraum beginnt heute neu.',
  trialSeatSelf:
    'Ihr Platz wäre der erste des Teams oberhalb von Pro, wodurch die kostenlose Testphase jetzt endet. Die Karte des Teams wird heute für jeden Platz mit dem vollen Preis belastet, und der Abrechnungszeitraum beginnt heute neu.',
  trialSeatPrice: 'Danach kostet der Platz von {{name}} {{price}}.',
  trialSeatPriceSelf: 'Danach kostet Ihr Platz {{price}}.',
  trialConfirm: 'Testphase beenden und auf {{plan}} umstellen',
  trialTitleSolo: 'Ein Upgrade beendet Ihre kostenlose Testphase',
  trialSolo:
    'Der Wechsel zu {{plan}} beendet Ihre Pro-Testphase jetzt. Ihre Karte wird heute mit dem vollen Preis von {{price}} belastet, und Ihr Abrechnungszeitraum beginnt heute neu.',
  trialOwner:
    'Wenn Sie Ihren Platz auf {{plan}} umstellen, endet die kostenlose Testphase des Teams jetzt. Die Karte des Teams wird heute für jeden Platz mit dem vollen Preis belastet, und der Abrechnungszeitraum beginnt heute neu. Die Plätze der Teammitglieder behalten ihre Tarife.',
  trialUpgradeConfirm: 'Testphase beenden und upgraden',
  priceMonthly: '{{price}} pro Platz / Monat',
  priceAnnual: '{{price}} pro Platz / Monat, jährliche Abrechnung',
  soloPriceMonthly: '{{price}} / Monat',
  soloPriceAnnual: '{{price}} / Monat, jährliche Abrechnung',
} satisfies NonNullable<PartialDictionary['planRaise']>;
