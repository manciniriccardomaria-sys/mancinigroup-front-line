import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

async function loadModule(entryPoint, plugins = []) {
  const result = await build({ entryPoints: [entryPoint], bundle: true, write: false, platform: 'node', format: 'esm', plugins });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
const model = await loadModule('src/negotiationModel.ts');
const customer = { fiscalCode: 'RSSMRA80A01H501U', firstName: 'Mario', lastName: 'Rossi', birthDate: '1980-01-01' };
const company = { identifierKind: 'company', vatNumber: '01234567897', companyName: 'Azienda di prova S.r.l.' };
const marinaEmail = 'b.marinamancinigroup@gmail.com';
const nicoleEmail = 'nicolemancinigroup@gmail.com';
const riccardoEmail = 'manciniriccardo9@gmail.com';
const rossellaEmail = 'rossellamancinigroup@gmail.com';
const valeriaEmail = 'valeriamancinigroup@gmail.com';
const angelaEmail = 's.angelamancinigroup@gmail.com';
const isabellaEmail = 'isabella.cappelluti@gmail.com';

test('the enabled employees have negotiations access', () => {
  assert.equal(model.hasNegotiationsAccess(` ${marinaEmail.toUpperCase()} `), true);
  assert.equal(model.hasNegotiationsAccess(nicoleEmail), true);
  assert.equal(model.hasNegotiationsAccess(` ${riccardoEmail.toUpperCase()} `), true);
  assert.equal(model.hasNegotiationsAccess(rossellaEmail), true);
  assert.equal(model.hasNegotiationsAccess(valeriaEmail), true);
  assert.equal(model.hasNegotiationsAccess(angelaEmail), true);
  assert.equal(model.hasNegotiationsAccess(isabellaEmail), true);
  for (const email of ['manciniriccardomaria@gmail.com', null, '']) assert.equal(model.hasNegotiationsAccess(email), false);
  for (const category of ['prevMotorTerzi', 'prevRetailTerzi', 'incassi', 'emissMotorSe', 'scegliAllianzConsegna', 'vitarivConsegna', 'winbackMag25', 'unknown']) assert.equal(model.isProposalCategory(category), false);
});

test('customer validation rejects missing data, malformed CF and impossible or future birthdays', () => {
  assert.equal(model.validateCustomer(customer, '2026-10-20'), '');
  for (const changes of [{ fiscalCode: '123' }, { firstName: ' ' }, { lastName: '' }, { birthDate: '2026-02-30' }, { birthDate: '2026-10-21' }]) assert.notEqual(model.validateCustomer({ ...customer, ...changes }, '2026-10-20'), '');
  assert.equal(model.normalizeFiscalCode(' rssmra80a01h501u '), customer.fiscalCode);
});

test('company proposals require an 11-digit VAT number and a company name', () => {
  assert.equal(model.validateCustomer(company, '2026-10-20'), '');
  for (const changes of [{ vatNumber: '1234567890' }, { vatNumber: customer.fiscalCode }, { companyName: ' ' }]) {
    assert.notEqual(model.validateCustomer({ ...company, ...changes }, '2026-10-20'), '');
  }
});

test('elapsed calendar days handle DST, leap years, today and future dates', () => {
  assert.equal(model.daysSinceProposal('2026-10-24', '2026-10-26'), 2);
  assert.equal(model.daysSinceProposal('2026-03-28', '2026-03-30'), 2);
  assert.equal(model.daysSinceProposal('2024-02-28', '2024-03-01'), 2);
  assert.equal(model.daysSinceProposal('2026-10-20', '2026-10-20'), 0);
  assert.equal(model.daysSinceProposal('2026-10-21', '2026-10-20'), 0);
});

test('imported compound names require review; previously entered separate names remain intact', () => {
  const imported = model.customerMatchFromRecord({ fiscalCode: customer.fiscalCode, clientName: 'DE ROSSI MARIO', birthDate: '1980-01-01' });
  assert.equal(imported.needsNameReview, true);
  assert.equal(imported.originalName, 'DE ROSSI MARIO');
  const saved = model.customerMatchFromRecord({ ...customer, lastName: 'De Rossi' });
  assert.equal(saved.needsNameReview, false);
  assert.equal(saved.lastName, 'De Rossi');
});

test('filters combine customer, exact source pair, proposal, birth date, period, status and elapsed days', () => {
  const deal = { ...customer, id: 'a', sourceCode: '000', sourceName: 'MOLFETTA UMBERTO', categoryId: 'smeg', proposalDate: '2026-10-10', status: 'ok' };
  const filters = { ...model.EMPTY_NEGOTIATION_FILTERS, search: 'rossi mario', source: '000|MOLFETTA UMBERTO', categoryId: 'smeg', status: 'ok', dateFrom: '2026-10-10', dateTo: '2026-10-10', birthDate: customer.birthDate, minDays: '10', maxDays: '10' };
  assert.deepEqual(model.filterNegotiations([deal, { ...deal, id: 'b', sourceName: "DIRETTA D'AGENZIA" }], filters, '2026-10-20').map(item => item.id), ['a']);
  assert.equal(model.filterNegotiations([deal], { ...filters, minDays: '11' }, '2026-10-20').length, 0);
});

test('companies are searchable by name and VAT number and excluded by a birth-date filter', () => {
  const common = { sourceCode: '098', sourceName: 'MANCINI RICCARDO MARIA', categoryId: 'smeg', proposalDate: '2026-10-10', status: 'open' };
  const items = [{ ...common, ...customer, id: 'person' }, { ...common, ...company, id: 'company' }];
  const find = filters => model.filterNegotiations(items, { ...model.EMPTY_NEGOTIATION_FILTERS, ...filters }, '2026-10-20').map(item => item.id);
  assert.deepEqual(find({}), ['company', 'person']);
  assert.deepEqual(find({ search: 'AZIENDA DI PROVA' }), ['company']);
  assert.deepEqual(find({ search: company.vatNumber }), ['company']);
  assert.deepEqual(find({ birthDate: customer.birthDate }), ['person']);
});

const firestoreMock = {
  name: 'negotiation-firestore',
  setup(builder) {
    builder.onResolve({ filter: /^firebase\/firestore$/ }, () => ({ path: 'firestore', namespace: 'mock' }));
    builder.onResolve({ filter: /^\.\/firebase$/ }, () => ({ path: 'firebase', namespace: 'mock' }));
    builder.onLoad({ filter: /^firebase$/, namespace: 'mock' }, () => ({ contents: 'export const db = {}; export const auth = { get currentUser() { return globalThis.negotiationUser; } };' }));
    builder.onLoad({ filter: /^firestore$/, namespace: 'mock' }, () => ({ contents: `
      export const collection = (db, name) => name;
      export const doc = (db, name, id) => typeof db === 'string' ? { name: db, id: 'generated' } : { name, id };
      export const query = (name, ...filters) => ({ name, filters });
      export const where = (...args) => args;
      export const limit = value => ['limit', value];
      export const serverTimestamp = () => 'server-time';
      const key = ref => ref.name + '/' + ref.id;
      const snap = value => ({ exists: () => value !== undefined, data: () => value });
      export const getDoc = async ref => {
        if (ref.name === 'customer_registry' && globalThis.denyRegistryLookup) throw { code: 'permission-denied' };
        return snap(globalThis.negotiationStore[key(ref)]);
      };
      export const getDocs = async q => {
        globalThis.negotiationReads.push(q);
        if (globalThis.negotiationReadFailures?.includes(q.name)) throw new Error('archive unavailable');
        const fiscalCode = q.filters.find(([field, operator]) => field === 'fiscalCode' && operator === '==')?.[2];
        const sourceCodes = q.filters.find(([field, operator]) => field === 'sourceCode' && operator === 'in')?.[2];
        const records = (globalThis.importedCustomers[q.name] || []).filter(record =>
          record.fiscalCode === fiscalCode && (!sourceCodes || sourceCodes.includes(record.sourceCode)));
        return { docs: records.map(data => ({ data: () => data })) };
      };
      export const onSnapshot = () => () => {};
      export const updateDoc = async (ref, data) => globalThis.negotiationWrites.push({ ref, data });
      export const runTransaction = async (db, callback) => {
        const staged = [];
        await callback({ get: getDoc, set: (ref, data, options) => staged.push({ ref, data, options }) });
        if (globalThis.failNegotiationCommit) throw new Error('simulated offline failure');
        for (const write of staged) globalThis.negotiationStore[key(write.ref)] = { ...(globalThis.negotiationStore[key(write.ref)] || {}), ...write.data };
        globalThis.negotiationWrites.push(...staged);
      };
    ` }));
  },
};
const service = await loadModule('src/negotiations.ts', [firestoreMock]);
const { getItalyDate } = await loadModule('src/lib/utils.ts');
function reset() {
  globalThis.negotiationUser = { uid: 'riccardo', email: riccardoEmail };
  globalThis.negotiationStore = {};
  globalThis.negotiationWrites = [];
  globalThis.negotiationReads = [];
  globalThis.importedCustomers = {};
  globalThis.negotiationReadFailures = [];
  globalThis.failNegotiationCommit = false;
  globalThis.denyRegistryLookup = false;
}
const proposal = () => ({ id: 'riccardo_deal-1', customer, categoryId: 'smeg', proposalLabel: 'SMEG', proposalDate: getItalyDate(), sourceCode: '098', sourceName: 'MANCINI RICCARDO MARIA' });

test('contacts are optional and saved values are available for the next proposal by CF', async () => {
  reset();
  await service.saveNegotiation(proposal());
  assert.equal((await service.findNegotiationCustomer(customer.fiscalCode, true)).phone, undefined);
  const phone = '+39 000 123 0000';
  const email = 'client@example.test';
  await service.saveNegotiation({ ...proposal(), id: 'riccardo_deal-2', customer: { ...customer, phone: ' ' + phone, email: email + ' ' } });
  const stored = globalThis.negotiationStore['negotiation_test_deals/riccardo_deal-2'];
  assert.equal(stored.phone, phone);
  assert.equal(stored.email, email);

  await service.saveNegotiation({ ...proposal(), id: 'riccardo_deal-3' });
  const match = await service.findNegotiationCustomer(customer.fiscalCode, true);
  assert.equal(match.phone, phone);
  assert.equal(match.email, email);
});

test('the CF lookup uses scoped imported phones and Referral email without using a source owner email', async () => {
  reset();
  const code = customer.fiscalCode;
  globalThis.negotiationStore['customer_registry/' + code] = { ...customer, sourceCodes: ['005'], email: 'out-of-source@example.test' };
  globalThis.negotiationStore['referral_people/' + code] = { ...customer, email: 'client@example.test' };
  globalThis.importedCustomers.new_clients = [
    { ...customer, sourceCode: '005', phone: '+39 000 000 0005' },
    { ...customer, sourceCode: '098', phone: '+39 000 000 0098', sourceOwnerEmail: 'owner@example.test' },
  ];
  const match = await service.findNegotiationCustomer(code, true);
  assert.equal(match.phone, '+39 000 000 0098');
  assert.equal(match.email, 'client@example.test');
  assert.equal((await service.findNegotiationCustomer(code)).phone, undefined);

  delete globalThis.negotiationStore['referral_people/' + code];
  assert.equal((await service.findNegotiationCustomer(code, true)).email, undefined);
  globalThis.negotiationUser = { uid: 'marina', email: marinaEmail };
  assert.equal((await service.findNegotiationCustomer(code, true)).phone, undefined);
});

test('conflicting imported phones and invalid saved contact strings require manual input', async () => {
  reset();
  const code = customer.fiscalCode;
  globalThis.negotiationStore['customer_registry/' + code] = customer;
  globalThis.importedCustomers.new_clients = [{ ...customer, sourceCode: '098', phone: '0000098010' }];
  globalThis.importedCustomers.expiration_records = [{ ...customer, sourceCode: '098', phone: '0000098011' }];
  assert.equal((await service.findNegotiationCustomer(code, true)).phone, undefined);
  await assert.rejects(service.saveNegotiation({ ...proposal(), customer: { ...customer, phone: 'telefono' } }), /telefono/);
  await assert.rejects(service.saveNegotiation({ ...proposal(), customer: { ...customer, email: 'senza-arroba' } }), /email/);
  assert.equal(globalThis.negotiationStore['negotiation_test_deals/riccardo_deal-1'], undefined);
});

const referralModel = await loadModule('src/referralModel.ts');
function referralSample(day, firstName) {
  const code = `DMORFR90A${String(day).padStart(2, '0')}Z000`;
  return { fiscalCode: code + referralModel.fiscalCodeCheckCharacter(code), firstName, lastName: 'Esempio', phone: '', email: '' };
}

test('Referral is enabled for Riccardo collaboratore only', () => {
  assert.equal(referralModel.hasReferralAccess(riccardoEmail), true);
  for (const email of [marinaEmail, nicoleEmail, rossellaEmail, valeriaEmail, angelaEmail, 'manciniriccardomaria@gmail.com', null]) {
    assert.equal(referralModel.hasReferralAccess(email), false);
  }
});

test('other employees can still save a standard proposal but cannot attach a referral', async () => {
  reset();
  globalThis.negotiationUser = { uid: 'marina', email: marinaEmail };
  const input = {
    ...proposal(), id: 'marina_deal-1', sourceCode: '005', sourceName: 'BARTOLI MARINA ANGELA',
  };
  await assert.rejects(service.saveNegotiation({ ...input, referrer: referralSample(1, 'Anna') }), /non autorizzato/);
  assert.deepEqual(globalThis.negotiationStore, {});
  await service.saveNegotiation(input);
  assert.equal(globalThis.negotiationStore['negotiation_test_deals/marina_deal-1'].referrerCode, undefined);
});

test('Promotion saves the proposal, counter and referral in one transaction', async () => {
  reset();
  const referrer = referralSample(1, 'Anna');
  const input = { ...proposal(), referrer };
  globalThis.failNegotiationCommit = true;
  await assert.rejects(service.savePromotionActivity(input), /simulated offline failure/);
  assert.deepEqual(globalThis.negotiationStore, {});

  globalThis.failNegotiationCommit = false;
  await service.savePromotionActivity(input);
  await service.savePromotionActivity(input);
  const store = globalThis.negotiationStore;
  assert.equal(store['negotiation_test_deals/riccardo_deal-1'].referrerCode, referrer.fiscalCode);
  assert.equal(store[`daily_reports/riccardo_${getItalyDate()}`].values.smeg, 1);
  assert.equal(store[`referral_people/${referrer.fiscalCode}`].isReferrer, true);
  assert.deepEqual(store[`referral_people/${customer.fiscalCode}`].tracking, {
    productId: 'smeg', contactStatus: 'da_contattare', outcome: 'open',
  });
});

test('Promotion reuses a referrer and preserves the existing consultation on subsequent proposals', async () => {
  reset();
  const referrer = referralSample(1, 'Anna');
  const secondReferee = referralSample(2, 'Bruno');
  const anotherReferrer = referralSample(3, 'Carla');
  await service.savePromotionActivity({ ...proposal(), referrer });
  const store = globalThis.negotiationStore;
  const mainReferee = store[`referral_people/${customer.fiscalCode}`];
  mainReferee.tracking.contactStatus = 'contattato';
  mainReferee.tracking.outcome = 'ok';

  await service.savePromotionActivity({ ...proposal(), id: 'riccardo_deal-2', referrer, categoryId: 'prevUltraCasa' });
  await service.savePromotionActivity({
    ...proposal(), id: 'riccardo_deal-3', referrer, customer: { ...secondReferee, birthDate: '1990-01-02' },
  });
  await assert.rejects(service.savePromotionActivity({ ...proposal(), id: 'riccardo_deal-4', referrer: anotherReferrer }), /già segnalato/);
  assert.equal(store[`referral_people/${secondReferee.fiscalCode}`].referrerCode, referrer.fiscalCode);
  assert.equal(store[`referral_people/${customer.fiscalCode}`].tracking.outcome, 'ok');
  assert.equal(store[`referral_people/${anotherReferrer.fiscalCode}`], undefined);
  assert.equal(store['negotiation_test_deals/riccardo_deal-4'], undefined);
  assert.equal(store[`daily_reports/riccardo_${getItalyDate()}`].values.smeg, 2);
});

test('a count-only Promotion activity can register a referral and be retried without incrementing twice', async () => {
  reset();
  const referrer = referralSample(1, 'Anna');
  const input = { ...proposal(), referrer, categoryId: 'recensioni', sourceCode: '', sourceName: '' };
  await service.savePromotionActivity(input);
  await service.savePromotionActivity(input);
  const store = globalThis.negotiationStore;
  assert.equal(store[`daily_reports/riccardo_${getItalyDate()}`].values.recensioni, 1);
  assert.equal(store[`referral_people/${customer.fiscalCode}`].referrerCode, referrer.fiscalCode);
  assert.equal(store['negotiation_test_deals/riccardo_deal-1'], undefined);
});

test('saving updates Riccardo’s operational report atomically and is idempotent on retry', async () => {
  reset();
  globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()] = { values: { smeg: 4, incassi: 3 } };
  await service.saveNegotiation(proposal());
  assert.deepEqual(globalThis.negotiationWrites.map(write => write.ref.name), ['negotiation_test_deals', 'negotiation_test_customers', 'daily_reports']);
  assert.deepEqual(globalThis.negotiationWrites[2].data.values, { smeg: 5, incassi: 3 });
  assert.equal(globalThis.negotiationWrites[0].data.status, 'open');
  await service.saveNegotiation(proposal());
  assert.equal(globalThis.negotiationWrites.length, 3);
});

test('a company proposal saves only company details and increments the report once', async () => {
  reset();
  const input = { ...proposal(), customer: { ...customer, ...company, companyName: ` ${company.companyName} ` } };
  await service.saveNegotiation(input);
  await service.saveNegotiation(input);
  assert.equal(globalThis.negotiationWrites.length, 3);
  const saved = globalThis.negotiationStore['negotiation_test_deals/' + input.id];
  assert.deepEqual([saved.identifierKind, saved.vatNumber, saved.companyName], Object.values(company));
  for (const field of Object.keys(customer)) assert.equal(Object.hasOwn(saved, field), false);
  assert.deepEqual(globalThis.negotiationStore['negotiation_test_customers/riccardo_' + company.vatNumber], {
    ...company, ownerUid: 'riccardo', updatedAt: 'server-time',
  });
  assert.deepEqual(globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()].values, { smeg: 1 });
  assert.equal((await service.findNegotiationCompany(company.vatNumber)).companyName, company.companyName);
  await assert.rejects(service.saveVitarivDelivery({ ...input, categoryId: 'vitarivConsegna' }), /persona fisica/);
});

test('Motor stores normalized vehicle details on the proposal and supports searching by plate', async () => {
  reset();
  const input = {
    ...proposal(), categoryId: 'prevMotorSe', proposalLabel: 'Motor',
    vehiclePlate: ' ab-123 cd ', coverageStartDate: '2028-02-29',
  };
  await service.saveNegotiation(input);
  await service.saveNegotiation(input);

  const motor = globalThis.negotiationStore['negotiation_test_deals/' + input.id];
  assert.equal(motor.vehiclePlate, 'AB123CD');
  assert.equal(motor.coverageStartDate, '2028-02-29');
  assert.equal(motor.proposalDate, getItalyDate());
  const savedCustomer = globalThis.negotiationStore['negotiation_test_customers/riccardo_' + customer.fiscalCode];
  assert.equal('vehiclePlate' in savedCustomer, false);
  assert.equal('coverageStartDate' in savedCustomer, false);
  assert.equal(globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()].values.prevMotorSe, 1);

  const search = { ...model.EMPTY_NEGOTIATION_FILTERS, search: 'ab-123 cd' };
  const olderMotor = { ...motor, vehiclePlate: undefined, coverageStartDate: undefined };
  assert.deepEqual(model.filterNegotiations([motor, olderMotor], search, getItalyDate()), [motor]);
});

test('Motor data is optional, stays specific to Motor and rejects invalid input before writing', async () => {
  reset();
  const motor = { ...proposal(), categoryId: 'prevMotorSe', proposalLabel: 'Motor' };
  await assert.rejects(service.saveNegotiation({ ...motor, vehiclePlate: '!ABC123' }), /targa/);
  await assert.rejects(service.saveNegotiation({ ...motor, coverageStartDate: '2026-02-30' }), /decorrenza/);
  await assert.rejects(service.saveNegotiation({ ...proposal(), vehiclePlate: 'AB123CD' }), /solo nei preventivi Motor/);
  assert.equal(globalThis.negotiationWrites.length, 0);

  await service.saveNegotiation({ ...motor, vehiclePlate: '', coverageStartDate: '' });
  const saved = globalThis.negotiationStore['negotiation_test_deals/' + motor.id];
  assert.equal('vehiclePlate' in saved, false);
  assert.equal('coverageStartDate' in saved, false);
});

test('company lookup uses the registry name and leaves conflicts for manual entry', async () => {
  reset();
  const path = 'customer_registry/' + company.vatNumber;
  globalThis.negotiationStore[path] = { identifierKind: 'company', clientName: company.companyName };
  assert.equal((await service.findNegotiationCompany(company.vatNumber)).companyName, company.companyName);
  globalThis.negotiationStore[path].hasConflicts = true;
  const conflict = await service.findNegotiationCompany(company.vatNumber);
  assert.equal(conflict.companyName, '');
  assert.match(conflict.notice, /più anagrafiche/);
  delete globalThis.negotiationStore[path];
  assert.equal(await service.findNegotiationCompany(company.vatNumber), null);
  globalThis.denyRegistryLookup = true;
  await assert.rejects(service.findNegotiationCompany(company.vatNumber), { code: 'permission-denied' });
  assert.deepEqual(globalThis.negotiationReads, []);
});

test('a failed commit leaves no customer, deal or report increments', async () => {
  reset(); globalThis.failNegotiationCommit = true;
  await assert.rejects(service.saveNegotiation(proposal()), /offline/);
  assert.deepEqual(globalThis.negotiationStore, {});
  assert.deepEqual(globalThis.negotiationWrites, []);
});

test('Marina can use both assigned sources and keeps counters in the existing daily report', async () => {
  reset();
  globalThis.negotiationUser = { uid: 'marina', email: marinaEmail };
  const reportPath = 'daily_reports/marina_' + getItalyDate();
  globalThis.negotiationStore[reportPath] = { emissSe: 3, values: { prevRetailSe: 2, smeg: 4 } };
  const marinaProposal = { ...proposal(), id: 'marina_deal-1', sourceCode: '005', sourceName: 'BARTOLI MARINA ANGELA' };
  await service.saveNegotiation(marinaProposal);
  await service.saveNegotiation(marinaProposal);
  await service.saveVitarivDelivery({ ...marinaProposal, id: 'marina_delivery-1', sourceCode: '043', categoryId: 'vitarivConsegna' });
  await service.adjustDetailedReportCount('emissMotorSe', 1);
  assert.equal(globalThis.negotiationStore['negotiation_test_deals/marina_deal-1'].ownerName, 'Marina Bartoli');
  assert.equal(globalThis.negotiationStore['negotiation_test_deliveries/marina_delivery-1'].sourceCode, '043');
  assert.deepEqual(globalThis.negotiationStore[reportPath].values, { prevRetailSe: 2, smeg: 5, vitarivConsegna: 1, emissMotorSe: 4 });
  assert.equal(globalThis.negotiationWrites.some(write => write.ref.name === 'negotiation_test_reports'), false);
  await assert.rejects(service.saveNegotiation({ ...marinaProposal, sourceCode: '098', sourceName: 'MANCINI RICCARDO MARIA' }), /fonte assegnata/);
});

test('Marina finds customers from other sources by exact fiscal code in each fallback archive', async () => {
  for (const archive of ['new_clients', 'call_tasks', 'expiration_records']) {
    reset();
    globalThis.negotiationUser = { uid: 'marina', email: marinaEmail };
    globalThis.importedCustomers = { [archive]: [{ ...customer, sourceCode: '008' }] };
    assert.equal((await service.findNegotiationCustomer(customer.fiscalCode)).firstName, 'Mario');
    for (const read of globalThis.negotiationReads) {
      assert.deepEqual(read.filters, [['fiscalCode', '==', customer.fiscalCode], ['limit', 10]]);
    }
    assert.equal(await service.findNegotiationCustomer('VRDLGI80A01H501K'), null);
  }
});

test('Nicoletta records negotiations for source 017 in her existing daily report', async () => {
  reset();
  globalThis.negotiationUser = { uid: 'nicole', email: nicoleEmail };
  const reportPath = 'daily_reports/nicole_' + getItalyDate();
  globalThis.negotiationStore[reportPath] = { values: { smeg: 2, incassi: 3 } };
  const input = { ...proposal(), id: 'nicole_deal-1', sourceCode: '017', sourceName: 'CECCHINI NICOLETTA' };
  await service.saveNegotiation(input);
  assert.deepEqual(globalThis.negotiationStore[reportPath].values, { smeg: 3, incassi: 3 });
  assert.equal(globalThis.negotiationStore['negotiation_test_deals/nicole_deal-1'].ownerName, 'Nicoletta Cecchini');
  await assert.rejects(service.saveNegotiation({ ...input, sourceCode: '005', sourceName: 'BARTOLI MARINA ANGELA' }), /fonte assegnata/);
});

test('Valeria, Rossella, Angela and Isabella can save to their assigned sources using their existing reports', async () => {
  for (const { uid, email, ownerName, sourceName, sourceCodes } of [
    { uid: 'valeria', email: valeriaEmail, ownerName: 'Maria Valeria Bellapianta', sourceName: 'BELLAPIANTA MARIA VALERIA', sourceCodes: ['008'] },
    { uid: 'rossella', email: rossellaEmail, ownerName: 'Rosa Ruggieri', sourceName: 'RUGGIERI ROSA', sourceCodes: ['003', '045'] },
    { uid: 'angela', email: angelaEmail, ownerName: 'Angela Sforza', sourceName: 'SFORZA ANGELA', sourceCodes: ['028', '082', '038'] },
    { uid: 'isabella', email: isabellaEmail, ownerName: 'Isabella Cappelluti', sourceName: 'CAPPELLUTI ISABELLA', sourceCodes: ['057', '022'] },
  ]) {
    reset();
    globalThis.negotiationUser = { uid, email };
    const reportPath = `daily_reports/${uid}_${getItalyDate()}`;
    globalThis.negotiationStore[reportPath] = { values: { incassi: 3, smeg: 2 } };
    for (const sourceCode of sourceCodes) {
      const id = `${uid}_deal-${sourceCode}`;
      await service.saveNegotiation({ ...proposal(), id, sourceCode, sourceName });
      assert.equal(globalThis.negotiationStore[`negotiation_test_deals/${id}`].ownerName, ownerName);
    }
    assert.deepEqual(globalThis.negotiationStore[reportPath].values, { incassi: 3, smeg: 2 + sourceCodes.length });
    await assert.rejects(service.saveNegotiation({ ...proposal(), id: `${uid}_other`, sourceCode: '017', sourceName: 'CECCHINI NICOLETTA' }), /fonte assegnata/);
  }
});

test('manual counters preserve proposal counts and never become negative', async () => {
  reset();
  await service.saveNegotiation(proposal());
  await service.adjustDetailedReportCount('incassi', 1);
  assert.deepEqual(globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()].values, { smeg: 1, incassi: 1 });
  await service.adjustDetailedReportCount('incassi', -1);
  await service.adjustDetailedReportCount('incassi', -1);
  assert.deepEqual(globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()].values, { smeg: 1, incassi: 0 });
  await service.adjustDetailedReportCount('emissProtection', 1);
  await service.adjustDetailedReportCount('emissVita', 1);
  await service.adjustDetailedReportCount('emissInfortuniConducente', 1);
  await service.adjustDetailedReportCount('emissInfortuniConducente', 1);
  await service.adjustDetailedReportCount('emissVita', -1);
  assert.deepEqual(globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()].values, {
    smeg: 1, incassi: 0, emissProtection: 1, emissVita: 0, emissInfortuniConducente: 2,
  });
  await assert.rejects(service.adjustDetailedReportCount('smeg', -1));
  for (const category of ['winbackMag25', 'prevRetailSe', 'emissRetailSe', 'vitarivConsegna', 'scegliAllianzGen26', 'unknown']) await assert.rejects(service.adjustDetailedReportCount(category, 1));
});

test('third-party Motor and Retail claims have independent counters from reception claims', async () => {
  reset();
  const reportPath = 'daily_reports/riccardo_' + getItalyDate();
  globalThis.negotiationStore[reportPath] = { values: { sinistriMotor: 2, sinistriRetail: 3 } };
  await service.adjustDetailedReportCount('sinistriMotorTerzi', 1);
  await service.adjustDetailedReportCount('sinistriRetailTerzi', 1);
  await service.adjustDetailedReportCount('sinistriRetailTerzi', 1);
  assert.deepEqual(globalThis.negotiationStore[reportPath].values, {
    sinistriMotor: 2, sinistriRetail: 3, sinistriMotorTerzi: 1, sinistriRetailTerzi: 2,
  });
});

test('third-party broker receipts and issuances reuse their configured report counters', async () => {
  reset();
  const reportPath = 'daily_reports/riccardo_' + getItalyDate();
  const brokerReceipts = '9h0aZqIsXe1wQWGI0rg4';
  const motorIssuances = 'G0V9EpSuekOj8ndBr10p';
  const retailIssuances = 'HTrbwYWdDHBk7ajDrxFn';
  globalThis.negotiationStore[reportPath] = {
    values: {
      incassi: 5, emissMotorSe: 4, emissRetailSe: 3,
      [brokerReceipts]: 2, [motorIssuances]: 1,
    },
  };
  await service.adjustDetailedReportCount(brokerReceipts, 1);
  await service.adjustDetailedReportCount(motorIssuances, -1);
  await service.adjustDetailedReportCount(retailIssuances, 1);
  assert.deepEqual(globalThis.negotiationStore[reportPath].values, {
    incassi: 5, emissMotorSe: 4, emissRetailSe: 3,
    [brokerReceipts]: 3, [motorIssuances]: 0, [retailIssuances]: 1,
  });
});

test('Vitariv saves customer details and a delivery atomically without opening a negotiation; retries do not duplicate', async () => {
  reset();
  globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()] = { values: { vitarivConsegna: 2, winbackMag25: 4 } };
  const delivery = { ...proposal(), categoryId: 'vitarivConsegna', proposalLabel: 'Vitariv · consegne effettuate' };
  await assert.rejects(service.saveNegotiation(delivery), /non prevede una proposta/);
  await service.saveVitarivDelivery(delivery);
  assert.deepEqual(globalThis.negotiationWrites.map(write => write.ref.name), ['negotiation_test_deliveries', 'negotiation_test_customers', 'daily_reports']);
  const saved = globalThis.negotiationWrites[0].data;
  assert.equal(saved.fiscalCode, customer.fiscalCode);
  assert.equal(saved.activityLabel, delivery.proposalLabel);
  assert.equal(saved.activityDate, getItalyDate());
  assert.equal(saved.status, undefined);
  assert.deepEqual(globalThis.negotiationWrites[2].data.values, { vitarivConsegna: 3, winbackMag25: 4 });
  await service.saveVitarivDelivery(delivery);
  assert.equal(globalThis.negotiationWrites.length, 3);
});

test('Vitariv rejects missing personal details and failures leave both the customer and delivery counter untouched', async () => {
  reset();
  const delivery = { ...proposal(), categoryId: 'vitarivConsegna', proposalLabel: 'Vitariv · consegne effettuate' };
  await assert.rejects(service.saveVitarivDelivery({ ...delivery, customer: { ...customer, birthDate: '' } }));
  await assert.rejects(service.saveVitarivDelivery({ ...delivery, categoryId: 'incassi' }));
  globalThis.failNegotiationCommit = true;
  await assert.rejects(service.saveVitarivDelivery(delivery), /offline/);
  assert.deepEqual(globalThis.negotiationStore, {});
  assert.deepEqual(globalThis.negotiationWrites, []);
});

test('Lovia continues the existing Protection counter; removed ScegliAllianz proposals cannot be added', async () => {
  reset();
  globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()] = { values: { contattiProtection: 3 } };
  await service.saveNegotiation({ ...proposal(), categoryId: 'contattiProtection', proposalLabel: 'Lovia · proposte presentate' });
  assert.equal(globalThis.negotiationWrites[0].data.proposalLabel, 'Lovia · proposte presentate');
  assert.equal(globalThis.negotiationWrites[2].data.values.contattiProtection, 4);
  await assert.rejects(service.saveNegotiation({ ...proposal(), categoryId: 'scegliAllianzGen26' }), /non prevede una proposta/);
});

test('each new ULTRA proposal records its own product without changing the legacy Retail total', async () => {
  reset();
  globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()] = { values: { prevRetailSe: 5 } };
  for (const categoryId of ['prevUltraSalute', 'prevUltraCasa', 'prevUltraImpresa']) {
    await service.saveNegotiation({ ...proposal(), id: `riccardo_${categoryId}`, categoryId, proposalLabel: categoryId });
  }
  assert.deepEqual(globalThis.negotiationStore['daily_reports/riccardo_' + getItalyDate()].values, { prevRetailSe: 5, prevUltraSalute: 1, prevUltraCasa: 1, prevUltraImpresa: 1 });
});

test('invalid source, date, category or unauthorized session cannot write', async () => {
  reset();
  for (const changes of [{ sourceCode: '005' }, { sourceName: 'wrong' }, { categoryId: 'incassi' }, { proposalDate: '2000-01-01' }]) await assert.rejects(service.saveNegotiation({ ...proposal(), ...changes }));
  globalThis.negotiationUser.email = 'manciniriccardomaria@gmail.com';
  await assert.rejects(service.saveNegotiation(proposal()), /riservata/);
  assert.deepEqual(globalThis.negotiationWrites, []);
});

test('lookup uses saved separate names first and otherwise finds imported clients with birth dates', async () => {
  reset();
  globalThis.negotiationStore['negotiation_test_customers/riccardo_' + customer.fiscalCode] = customer;
  assert.equal((await service.findNegotiationCustomer(customer.fiscalCode)).firstName, 'Mario');
  assert.equal(globalThis.negotiationReads.length, 0);
  globalThis.negotiationStore = {};
  globalThis.importedCustomers = { call_tasks: [{ fiscalCode: customer.fiscalCode, clientName: 'ROSSI MARIO', sourceCode: '098', birthDate: customer.birthDate }] };
  assert.equal((await service.findNegotiationCustomer(customer.fiscalCode)).birthDate, customer.birthDate);
  assert.equal(globalThis.negotiationReads.length, 3);
  globalThis.importedCustomers = {};
  assert.equal(await service.findNegotiationCustomer(customer.fiscalCode), null);
});

test('negotiation notes support multiline text and clearing without touching the outcome or counters', async () => {
  reset();
  const ref = { name: 'negotiation_test_deals', id: 'riccardo_deal-1' };
  await service.setNegotiationNotes(ref.id, '  Richiamare venerdì.\nInviare il preventivo.  ');
  await service.setNegotiationNotes(ref.id, '  ');
  await assert.rejects(service.setNegotiationNotes(ref.id, 'a'.repeat(model.NEGOTIATION_NOTES_MAX_LENGTH + 1)), /al massimo/);
  globalThis.negotiationUser = { uid: 'marina', email: marinaEmail };
  await assert.rejects(service.setNegotiationNotes('marina_deal-1', 'Una nota'), /profili abilitati/);
  assert.deepEqual(globalThis.negotiationWrites, [
    { ref, data: { notes: 'Richiamare venerdì.\nInviare il preventivo.', updatedAt: 'server-time' } },
    { ref, data: { notes: '', updatedAt: 'server-time' } },
  ]);
});

test('OK/KO updates the outcome without changing proposal dates or counters', async () => {
  reset();
  await service.setNegotiationStatus('riccardo_deal-1', 'ok');
  assert.deepEqual(globalThis.negotiationWrites, [{ ref: { name: 'negotiation_test_deals', id: 'riccardo_deal-1' }, data: { status: 'ok', updatedAt: 'server-time' } }]);
});

test('the master registry supplies compound names directly without scanning campaign archives', async () => {
  reset();
  globalThis.negotiationStore['customer_registry/' + customer.fiscalCode] = { ...customer, lastName: 'De Rossi', clientName: 'DE ROSSI MARIO', needsNameReview: false };
  const found = await service.findNegotiationCustomer(customer.fiscalCode);
  assert.equal(found.lastName, 'De Rossi'); assert.equal(found.needsNameReview, false);
  assert.equal(globalThis.negotiationReads.length, 0);
  globalThis.negotiationStore['customer_registry/' + customer.fiscalCode].hasConflicts = true;
  const conflict = await service.findNegotiationCustomer(customer.fiscalCode);
  assert.equal(conflict.firstName, ''); assert.equal(conflict.birthDate, ''); assert.match(conflict.notice, /discordanti/);
});

test('a failed legacy archive cannot hide a client found in another archive', async () => {
  reset(); globalThis.negotiationReadFailures = ['new_clients'];
  globalThis.importedCustomers = { call_tasks: [{ ...customer, clientName: 'ROSSI MARIO', sourceCode: '098' }] };
  assert.equal((await service.findNegotiationCustomer(customer.fiscalCode)).firstName, 'Mario');
  globalThis.importedCustomers = {};
  await assert.rejects(service.findNegotiationCustomer(customer.fiscalCode), /archive unavailable/);
});
