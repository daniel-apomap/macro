import type { PartialDictionary } from '../dictionary';

export default {
  endsPlanTitle: 'Mit dem Beitritt endet Ihr Tarif {{plan}}',
  endsPlanBody:
    'Wenn Sie {{team}} beitreten, endet Ihr persönlicher Tarif {{plan}} sofort, und die ungenutzte Zeit wird Ihrer Karte erstattet. Befinden Sie sich noch in der kostenlosen Testphase, endet diese einfach. Wenn {{team}} für seine Mitglieder zahlt, übernimmt es Ihren Platz; nutzt es den kostenlosen Tarif, wechseln auch Sie in den kostenlosen Tarif.',
  endsPlanBodyUnnamed:
    'Wenn Sie diesem Team beitreten, endet Ihr persönlicher Tarif {{plan}} sofort, und die ungenutzte Zeit wird Ihrer Karte erstattet. Befinden Sie sich noch in der kostenlosen Testphase, endet diese einfach. Wenn das Team für seine Mitglieder zahlt, übernimmt es Ihren Platz; nutzt es den kostenlosen Tarif, wechseln auch Sie in den kostenlosen Tarif.',
  endsPlanConfirm: 'Team beitreten',
} satisfies NonNullable<PartialDictionary['teamJoin']>;
