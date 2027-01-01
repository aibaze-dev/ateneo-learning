// «Install the app on your phone», on the purchase page and in the delivery email. Pure, for
// both sides and the tests.

// A purchase brings this help when its main product is an app: a delivery with the `main` role
// that `storeProductDeliverables` marked as an app. An app sold only as a bonus or an extra, or
// one whose product was deleted (its copied link has no mark), brings none.
export const mainIsApp = (deliveries = []) => deliveries.some(link => link.role === 'main' && link.app === true);

// The steps a buyer reads, by the system of their device (`detectPlatform().operatingSystem`):
// their own phone's, or both where it is not known — a computer, and every email.
export function installSteps(labels, system) {
  if (system === 'android') return [labels.installAndroid];
  if (system === 'ios' || system === 'ipados') return [labels.installIphone];
  return [labels.installAndroid, labels.installIphone];
}
