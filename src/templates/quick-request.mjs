/* ==========================================================================
   HERO QUICK REQUEST
   The first screen starts the request. A visitor picks the situation in plain
   words, then leaves a name and a number. Without JavaScript each situation
   is an ordinary link to the full form, so nothing here is a dead control.
   ========================================================================== */

import { html } from '../lib/html.mjs';
import { site } from '../data/site.mjs';
import { quickRequest } from '../data/quick-request.mjs';
import { uiIcons } from '../data/icons.mjs';

export const quickRequestCard = () => html`
            <div class="qr-card" id="quickRequest" data-quick-request aria-labelledby="qrHeading">
                <p class="qr-eyebrow"><span class="qr-pulse" aria-hidden="true"></span> Dispatch is staffed 24/7</p>
                <h2 class="qr-heading" id="qrHeading">${quickRequest.heading}</h2>
                <p class="qr-intro">${quickRequest.intro}</p>

                <ul class="qr-options" role="list" data-qr-options>
                    ${quickRequest.situations.map((s) => html`
                    <li><a href="#quote" class="qr-option${s.emergency ? ' qr-option--urgent' : ''}" data-situation="${s.id}">
                        <span class="qr-option__label">${s.label}</span>
                        <span class="qr-option__hint">${s.hint}</span>
                    </a></li>`)}
                </ul>

                <div class="qr-step" data-qr-step hidden>
                    <button type="button" class="qr-back" data-qr-back>&larr; Change</button>
                    <p class="qr-chosen" data-qr-chosen tabindex="-1"></p>

                    <div class="qr-urgent" data-qr-urgent hidden>
                        <p class="qr-urgent__lead"><strong>In danger right now? Call 911 first.</strong></p>
                        <a class="btn-gold btn-gold--block qr-call" href="tel:${site.phone.e164}">
                            ${uiIcons.bolt('class="ui-icon ui-icon--lg ui-icon--filled"')} Call Fused dispatch ${site.phone.display}
                        </a>
                        <p class="qr-urgent__or">Or leave your number below and dispatch calls you.</p>
                    </div>

                    <form id="quickRequestForm" class="qr-form" novalidate>
                        <div class="qr-field">
                            <label for="qrName">Your name</label>
                            <input id="qrName" name="qrName" type="text" autocomplete="name" required enterkeyhint="next">
                        </div>
                        <div class="qr-field">
                            <label for="qrPhone">Best phone number</label>
                            <input id="qrPhone" name="qrPhone" type="tel" inputmode="tel" autocomplete="tel" required enterkeyhint="next">
                        </div>
                        <div class="qr-field">
                            <label for="qrDetails">Where and when <span class="qr-optional">(optional)</span></label>
                            <input id="qrDetails" name="qrDetails" type="text" autocomplete="off" placeholder="e.g. Lake Travis home, this Saturday night" enterkeyhint="send">
                        </div>
                        <div class="hp-field" aria-hidden="true">
                            <label for="qrWebsite">Leave this field empty</label>
                            <input type="text" id="qrWebsite" name="website" tabindex="-1" autocomplete="off">
                        </div>
                        <button type="submit" class="btn-gold btn-gold--block btn-gold--lg">Request a call back</button>
                        <p class="qr-fine">Confidential. We use your number only to answer this request. <a href="privacy">Privacy</a></p>
                    </form>
                    <p class="qr-status" id="qrStatus" role="status" aria-live="polite" tabindex="-1"></p>
                </div>

                <p class="qr-alt"><a href="#quote">Prefer the detailed form</a><span aria-hidden="true"> · </span><a href="#assessment">60-second threat assessment</a></p>
            </div>`;
