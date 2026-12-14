// A made-up production company's year for Team Budget's specs (331, 332): crew on day and hourly rates and one on a
// salary, a rate card for a hired person's role, shoots in pounds and in euros, pay and running costs, the team's own
// plan, seats and storage. Every name, client and amount is invented.
module.exports = () => {
  const paid = Date.parse('2026-11-20T12:00:00');
  return {
    profile: { currency: '£', updatedAt: 1 },
    billing: { tfin: { region: 'GB', buffer: 2, fx: { EUR: 0.85 }, over: {}, updatedAt: 1 }, updatedAt: 1 },
    crew: [{ id: 'c1', name: 'Sam', role: 'Camera operator', rate: 500, rateUnit: 'day' }, { id: 'c2', name: 'Jo', role: 'Sound', rate: 40, rateUnit: 'hour' }, { id: 'c3', name: 'Kim', role: 'Producer', rate: 450, rateUnit: 'day' }],
    rateCards: [{ id: 'rc1', name: 'Standard', currency: 'GBP', isDefault: true, defAt: 1, clients: [], rows: [{ id: 'r1', what: 'role', ref: 'Gaffer', day: 300 }] }],
    projects: [{ id: 'pr1', name: 'Harbour series', status: 'Active' }],
    gear: [{ id: 'g1', name: 'Camera body', category: 'Cameras', qty: 2, value: 3000, price: 4000 }, { id: 'g2', name: '=HYPERLINK("x")', category: 'Grip', qty: 1, value: 100 }],
    bookings: [
      { id: 'b1', title: 'Harbour day one', client: 'Ann Media', date: '2026-11-10', endDate: '2026-11-11', status: 'Delivered', projectId: 'pr1', crew: ['c1', 'c3'], hires: [{ id: 'h1', name: 'Lee', role: 'Gaffer' }],
        quote: { calc: 2, status: 'Accepted', taxRate: 20, lines: [{ desc: 'Shoot', qty: 1, price: 5000 }] },
        invoice: { calc: 2, number: 'INV-1', date: '2026-11-12', status: 'Paid', paidAt: paid, taxRate: 20, lines: [{ desc: 'Shoot', qty: 1, price: 5000 }], payments: [] },
        budget: { lines: [{ id: 'l1', cat: 'Equipment hire', desc: 'Lens hire', qty: 1, rate: 800, actual: 900 }, { id: 'l2', src: 'crew:c1', cat: 'Crew', desc: 'Sam', qty: 2, rate: 500, actual: 1000 }], contingency: 10, region: 'GB', dept: 'd1', updatedAt: 1 } },
      { id: 'b2', title: 'Berlin interview', client: 'Bob GmbH', date: '2026-12-20', status: 'Confirmed', crew: [],
        quote: { calc: 2, status: 'Sent', taxRate: 0, lines: [{ desc: 'Interview', qty: 1, price: 3000 }] },
        budget: { lines: [{ id: 'l3', cat: 'Locations & permits', desc: 'Studio', qty: 1, rate: 1000, actual: '' }], region: 'DE', currency: 'EUR', updatedAt: 1 } },
      { id: 'b3', title: 'Maybe a music video', client: 'Cat', date: '2027-01-15', status: 'Enquiry', crew: ['c2'], quote: { calc: 2, status: 'Sent', lines: [{ qty: 1, price: 2000 }] } },
      { id: 'b4', title: 'Harbour day two', client: 'Ann Media', date: '2027-02-01', status: 'Confirmed', projectId: 'pr1', crew: ['c2'], quote: { calc: 2, status: 'Accepted', lines: [{ qty: 1, price: 1500 }] } },
      { id: 'b5', title: 'Cancelled shoot', client: 'Dan', date: '2026-11-15', status: 'Cancelled', crew: ['c1'], quote: { calc: 2, status: 'Sent', lines: [{ qty: 1, price: 900 }] } },
    ],
    teamPay: [
      { id: 'p1', type: 'salary', name: 'Kim', crewId: 'c3', amount: 3000, every: 'month', from: '2026-01-01', currency: 'GBP', dept: 'd1' },
      { id: 'p2', type: 'overhead', name: 'Editing software', cat: 'Software', amount: 600, every: 'year', from: '2026-01-01' },
      { id: 'p3', type: 'extra', name: 'Employer pension, Kim', crewId: 'c3', amount: 90, every: 'month', from: '2026-01-01', projectId: 'pr1' },
      { id: 'p4', type: 'overhead', name: 'Cloud backup', cat: 'Software', amount: 10, every: 'month', currency: 'USD', from: '2026-01-01' },
    ],
    teamBilling: { state: 'paid', seatSubs: [{ qty: 3, until: 0 }], storageSubs: [{ kind: 'store50', qty: 1, until: 0 }] },
    depts: [{ id: 'd1', name: 'Documentary' }],
  };
};
