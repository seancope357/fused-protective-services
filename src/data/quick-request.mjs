/* ==========================================================================
   HERO QUICK REQUEST — the situations a visitor can start from.
   A visitor names what they need protected in their own words, not in our
   division catalogue. Each situation maps to an existing division by its
   quoteValue (the contract the full form and the intake API already use), so
   triage, emergency paging and the portal treat a quick request exactly like
   a full one. tests/quick-request.test.mjs fails if a mapping drifts.
   ========================================================================== */

import { armedPreferences } from './intake.mjs';

export const quickRequest = {
    heading: 'What do you need protected?',
    intro: 'Choose a service, then leave your name and number for a callback.',
    /** Marks quick requests in the lead’s notes, so their share of leads can be counted. */
    marker: 'Quick request from the homepage.',
    situations: [
        { id: 'event', label: 'Events & venues', hint: 'Galas, concerts, private parties', division: 'Special Event & Venue Security', armed: 'recommend' },
        { id: 'person', label: 'Personal protection', hint: 'Close protection, travel, VIPs', division: 'Executive & VIP Close Protection (Level IV PPO)', armed: 'armed' },
        { id: 'home', label: 'Homes & ranches', hint: 'Residences, estates, while you travel', division: 'Private Estate & Ranch Defense', armed: 'recommend' },
        { id: 'business', label: 'Business property', hint: 'Offices, lots, patrols', division: 'Commercial & Property Patrol', armed: 'recommend' },
        { id: 'site', label: 'Construction sites', hint: 'Overnight watch, equipment', division: 'Construction Site Security', armed: 'recommend' },
        { id: 'nightlife', label: 'Dining & nightlife', hint: 'Bars, restaurants, clubs', division: 'Restaurant, Bar & Nightlife Venue Security', armed: 'recommend' },
        { id: 'threat', label: 'Urgent security request', hint: 'Call 911 if you’re in immediate danger.', division: 'Emergency Tactical Dispatch', armed: 'armed', emergency: true }
    ]
};

/** The slice the browser needs (the #fps-config island): armed preference resolved to its form value. */
export const quickRequestClient = () => ({
    marker: quickRequest.marker,
    situations: quickRequest.situations.map(({ id, label, division, armed, emergency }) => ({
        id, label, division, armedPreference: armedPreferences[armed], emergency: Boolean(emergency)
    }))
});
