/* ==========================================================================
   DISPATCH BAR + FOOTER
   ========================================================================== */

import { html } from '../lib/html.mjs';
import { site, navItems, legalLinks, portalUrl } from '../data/site.mjs';
import { callLink, placeholderFlag } from './partials.mjs';

/* `quote` adds a second, primary action that opens the guided request form.
   Only the home page passes it: a careers visitor is not a buyer. */
export const dispatchBar = ({ quote } = {}) => html`
    <div class="floating-dispatch-bar">
        <div class="pulse-dot" aria-hidden="true"></div>
        <span class="dispatch-label">DISPATCH</span>
        ${callLink({ className: 'btn-quick-call', label: `Call ${site.phone.display}` })}${quote ? html`
        <a href="${quote}" class="btn-quick-quote">Get a quote</a>` : ''}
    </div>`;

export const footer = (isCareers = false) => html`
    <footer class="footer-block">
        <div class="container">
            <img src="${site.logo}" alt="" class="footer-badge-img" width="110" height="110">
            <div class="footer-wordmark">${site.name.toUpperCase()}</div>
            <p class="footer-motto">${site.motto}</p>

            <nav class="footer-menu" aria-label="Footer">
                ${navItems.map((item) => {
                    const href = isCareers && item.href.startsWith('#') ? `index.html${item.href}` : item.href;
                    return html`<a href="${href}">${item.drawerLabel}</a>`;
                })}
                <a href="tel:${site.phone.e164}"${site.phone.placeholder ? ' data-placeholder="phone"' : ''}>Dispatch</a>${placeholderFlag(site.phone, 'phone')}
                <a href="${portalUrl}/login" rel="noopener">Client Portal</a>
            </nav>
            <nav class="footer-menu footer-menu--legal" aria-label="Legal">
                ${legalLinks.map((l) => html`<a href="${l.href}">${l.label}</a>`)}
            </nav>

            <p class="footer-areas">
                <span class="footer-areas-label">Areas of Operation</span>
                ${site.areaServed.map((a) => (a.type === 'State' ? `Statewide ${a.name}` : a.name)).join(' \u2022 ')}
            </p>

            <p class="footer-license"${site.licenseNumber.placeholder ? ' data-placeholder="license"' : ''}>
                <span class="footer-license-label">${site.licenseNumber.label}</span>
                <span class="footer-license-value">${site.licenseNumber.value}</span>${placeholderFlag(site.licenseNumber, 'licence number')}
            </p>
            <p class="footer-disclaimer">
                ${site.name} is a licensed and insured private security company operating in full compliance with the Texas Department of Public Safety Private Security Bureau (PSB). All rights reserved.
            </p>
            <p class="footer-credit">&copy; ${site.copyrightYear} ${site.name}. Built &amp; Powered by Apex Digital Engineering.</p>
        </div>
    </footer>`;
