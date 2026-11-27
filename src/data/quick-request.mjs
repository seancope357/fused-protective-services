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
    intro: 'Pick one. Then leave a name and number and dispatch calls you back. Three fields, no forms to decode.',
    /** Marks quick requests in the lead's notes, so their share of leads can be counted. */
    marker: 'Quick request from the homepage.',
    situations: [
        { id: 'event', label: 'An event or venue', hint: 'Galas, concerts, private parties', division: 'Special Event & Venue Security', armed: 'recommend' },
        { id: 'person', label: 'A person or executive', hint: 'Close protection, travel, VIPs', division: 'Executive & VIP Close Protection (Level IV PPO)', armed: 'armed' },
        { id: 'home', label: 'A home, estate or ranch', hint: 'Residences, while you travel', division: 'Private Estate & Ranch Defense', armed: 'recommend' },
        { id: 'business', label: 'A business or property', hint: 'Offices, lots, patrols', division: 'Commercial & Property Patrol', armed: 'recommend' },
        { id: 'site', label: 'A construction site', hint: 'Overnight watch, equipment', division: 'Construction Site Security', armed: 'recommend' },
        { id: 'nightlife', label: 'A bar, restaurant or club', hint: 'Door teams, crowd control', division: 'Restaurant, Bar & Nightlife Venue Security', armed: 'recommend' },
        { id: 'threat', label: 'Someone is threatening me now', hint: 'Urgent: we answer first', division: 'Emergency Tactical Dispatch', armed: 'armed', emergency: true }
    ]
};

/** The slice the browser needs (the #fps-config island): armed preference resolved to its form value. */
export const quickRequestClient = () => ({
    marker: quickRequest.marker,
    situations: quickRequest.situations.map(({ id, label, division, armed, emergency }) => ({
        id, label, division, armedPreference: armedPreferences[armed], emergency: Boolean(emergency)
    }))
});
