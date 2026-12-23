const TASHKENT = 'Asia/Tashkent';
const dayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TASHKENT, year: 'numeric', month: '2-digit', day: '2-digit',
});

function localDate(date) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateRange(query, now) {
  const today = localDate(new Date(now()));
  const from = query.from ?? today;
  const to = query.to ?? today;
  if (!validDate(from) || !validDate(to) || from > to) throw new Error('from va to YYYY-MM-DD formatida bo‘lishi, from to dan keyin bo‘lmasligi kerak.');
  const fromDate = new Date(`${from}T00:00:00+05:00`);
  const toExclusive = new Date(new Date(`${to}T00:00:00+05:00`).getTime() + 86400000);
  if ((toExclusive - fromDate) / 86400000 > 3660) throw new Error('Hisobot oralig‘i 3660 kundan oshmasligi kerak.');
  return { from, to, fromDate, toExclusive };
}

function dueMonths(createdDate, asOfDate, termMonths, paymentDay, paymentStartMonth) {
  const [year, month] = createdDate.split('-').map(Number);
  const [asYear, asMonth] = asOfDate.split('-').map(Number);
  const months = Math.min(termMonths, (asYear - year) * 12 + asMonth - month + (paymentStartMonth === 'sale_month' ? 1 : 0));
  if (months <= 0) return 0;
  return installmentDueDate(createdDate, months, paymentDay, paymentStartMonth) <= asOfDate ? months : months - 1;
}

function installmentDueDate(createdDate, installment, paymentDay, paymentStartMonth) {
  const [year, month, day] = createdDate.split('-').map(Number);
  const offset = paymentStartMonth === 'sale_month' ? installment - 1 : installment;
  const index = year * 12 + month - 1 + offset;
  const dueYear = Math.floor(index / 12);
  const dueMonth = index % 12 + 1;
  const lastDay = new Date(Date.UTC(dueYear, dueMonth, 0)).getUTCDate();
  let dueDay = Math.min(paymentDay ?? day, lastDay);
  if (offset === 0 && installment === 1 && dueDay < day) dueDay = lastDay;
  return `${dueYear}-${String(dueMonth).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`;
}

function installmentNumber(customer, month) {
  const created = localDate(customer.createdAt);
  return (Number(month.slice(0, 4)) - Number(created.slice(0, 4))) * 12 +
    Number(month.slice(5, 7)) - Number(created.slice(5, 7)) + (customer.paymentStartMonth === 'sale_month' ? 1 : 0);
}

function overdueAmount(customer, asOfDate, remaining) {
  if (!Number.isSafeInteger(customer.totalPrice) || !Number.isSafeInteger(customer.downPayment) ||
      !Number.isSafeInteger(customer.totalPaid) || !Number.isSafeInteger(customer.remainingBalance) ||
      !Number.isInteger(customer.termMonths) || customer.termMonths < 1 || customer.termMonths > 120 ||
      !(customer.createdAt instanceof Date) || Number.isNaN(customer.createdAt.getTime()) ||
      customer.downPayment < 0 || customer.downPayment > customer.totalPrice ||
      customer.totalPaid < customer.downPayment || customer.remainingBalance < 0 ||
      customer.totalPaid + customer.remainingBalance !== customer.totalPrice) return null;
  if (remaining) {
    const created = localDate(customer.createdAt);
    return [...remaining.entries()].reduce((sum, [month, amount], index) =>
      sum + (installmentDueDate(created, index + 1, customer.paymentDay, customer.paymentStartMonth) <= asOfDate ? amount : 0), 0);
  }
  const financed = customer.totalPrice - customer.downPayment;
  const elapsed = dueMonths(localDate(customer.createdAt), asOfDate, customer.termMonths, customer.paymentDay, customer.paymentStartMonth);
  const scheduled = Number(BigInt(financed) * BigInt(elapsed) / BigInt(customer.termMonths));
  return Math.min(customer.remainingBalance, Math.max(0, scheduled - (customer.totalPaid - customer.downPayment)));
}

function monthlyExpected(customer, month) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ||
      !Number.isSafeInteger(customer.totalPrice) || !Number.isSafeInteger(customer.downPayment) ||
      !Number.isSafeInteger(customer.totalPaid) || !Number.isSafeInteger(customer.remainingBalance) ||
      !Number.isInteger(customer.termMonths) || customer.termMonths < 1 || customer.termMonths > 120 ||
      !(customer.createdAt instanceof Date) || Number.isNaN(customer.createdAt.getTime()) ||
      customer.downPayment < 0 || customer.downPayment > customer.totalPrice ||
      customer.totalPaid < customer.downPayment || customer.totalPaid + customer.remainingBalance !== customer.totalPrice) return null;
  const installment = installmentNumber(customer, month);
  if (installment < 1 || installment > customer.termMonths) return null;
  const financed = BigInt(customer.totalPrice - customer.downPayment);
  const term = BigInt(customer.termMonths);
  const throughMonth = Number(financed * BigInt(installment) / term);
  const throughPrevious = Number(financed * BigInt(installment - 1) / term);
  return { amount: throughMonth - throughPrevious, throughMonth };
}

function collectionWorkItem(customer, asOfDate, remaining) {
  const overdue = overdueAmount(customer, asOfDate, remaining);
  if (overdue === null || customer.remainingBalance <= 0) return null;
  const financed = customer.totalPrice - customer.downPayment;
  const installmentPaid = customer.totalPaid - customer.downPayment;
  if (financed <= 0 || installmentPaid >= financed) return null;
  const createdDate = localDate(customer.createdAt);
  let dueDate = null;
  for (let month = 1; month <= customer.termMonths; month++) {
    const cumulative = Number(BigInt(financed) * BigInt(month) / BigInt(customer.termMonths));
    const monthKey = installmentDueDate(createdDate, month, customer.paymentDay, customer.paymentStartMonth).slice(0, 7);
    if (remaining ? (remaining.get(monthKey) ?? 0) > 0 : cumulative > installmentPaid) {
      dueDate = installmentDueDate(createdDate, month, customer.paymentDay, customer.paymentStartMonth);
      break;
    }
  }
  if (!dueDate || dueDate > asOfDate) return null;
  const daysOverdue = Math.round((Date.parse(`${asOfDate}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86400000);
  return { dueDate, daysOverdue, dueAmount: overdue, noInstallmentPaid: installmentPaid === 0 };
}

function csvCell(value) {
  const string = String(value ?? '');
  const safe = /^\s*[=+@-]/.test(string) || /^[\t\r\n]/.test(string) ? `'${string}` : string;
  return `"${safe.replaceAll('"', '""')}"`;
}

function csv(columns, rows) {
  return `\uFEFF${[columns.map(([header]) => csvCell(header)).join(','),
    ...rows.map((row) => columns.map(([, key]) => csvCell(row[key])).join(','))].join('\r\n')}\r\n`;
}

module.exports = { localDate, validDate, dateRange, overdueAmount, monthlyExpected, installmentDueDate, installmentNumber, collectionWorkItem, csv };
