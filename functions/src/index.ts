import { initializeApp } from 'firebase-admin/app';

initializeApp();

export { createKioskPairingCode, exchangeKioskPairingCode } from './kioskAuth';
export { syncNextBillOnUtilityWrite, syncNextBillOnMaskChange } from './kioskSummary';
export { homeWebhook, rotateWebhookSecret } from './webhooks';
export { triggerSmartHomeAction, saveSmartHomeBridge, getSmartHomeBridge } from './smartHomeProxy';
export { scheduledMaintenance } from './scheduled';
