/**
 * Authority & E-E-A-T SSR Templates for STIHLDecoder.nl
 * Phase 103 — GEO authority, transparency and feedback pages.
 *
 * Provides one shared, dependency-free layout for the eight trust pages so the
 * site can explain who publishes the technical content, which sources are used,
 * how verification works and how visitors can submit corrections.
 */

import { PRIMARY_ORIGIN } from '../config.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { renderSeoMeta } from './SeoMeta.js';
import {
  AMAZON_ASSOCIATES_DISCLOSURE_EN,
  AMAZON_ASSOCIATES_DISCLOSURE_NL,
  AFFILIATE_DISCLOSURE_TEXT,
  AFFILIATE_INDEPENDENCE_TEXT,
  OEM_AFTERMARKET_NOTICE
} from '../affiliate/AffiliateDisclosure.js';

const REVIEW_DATE_LABEL = '2 december 2026';

export const AUTHORITY_PAGES = [
  {
    slug: 'over',
    title: 'Over STIHLDecoder.nl — onafhankelijke technische naslag',
    description: 'Wat STIHLDecoder.nl wel en niet is: een onafhankelijke technische naslag voor serienummers, onderdeelnummers en zichtbare bronstatus bij STIHL machines.',
    navLabel: 'Over ons',
    h1: 'Over STIHLDecoder.nl'
  },
  {
    slug: 'contact',
    title: 'Contact en feedback | STIHLDecoder.nl',
    description: 'Stuur een vraag, correctie of opmerking over de technische inhoud van STIHLDecoder.nl via het feedbackformulier.',
    navLabel: 'Contact',
    h1: 'Contact en feedback'
  },
  {
    slug: 'methodologie',
    title: 'Onderzoeksmethodologie en bronstatus',
    description: 'Hoe STIHLDecoder model- en onderdeeldata verzamelt, welke bronnen worden gebruikt en wat de statuslabels voor compatibiliteit betekenen.',
    navLabel: 'Methodologie',
    h1: 'Onderzoeksmethodologie en bronstatus'
  },
  {
    slug: 'bronnen',
    title: 'Bronnenoverzicht en verificatie',
    description: 'Overzicht van de brontypes achter de model- en onderdeeldata van STIHLDecoder.nl en hoe u per model de zichtbare bronstatus controleert.',
    navLabel: 'Bronnen',
    h1: 'Bronnenoverzicht en verificatie'
  },
  {
    slug: 'auteur',
    title: 'Auteursprofiel: Gellius Snippe',
    description: 'Wie de technische inhoud van STIHLDecoder.nl beheert en onderhoudt, en hoe correcties en bronverificatie zijn belegd.',
    navLabel: 'Auteur',
    h1: 'Auteursprofiel: Gellius Snippe'
  },
  {
    slug: 'onafhankelijkheid',
    title: 'Onafhankelijkheidsverklaring',
    description: 'STIHLDecoder.nl is niet verbonden aan, gemachtigd door of goedgekeurd door STIHL. Lees hoe redactionele onafhankelijkheid is geborgd.',
    navLabel: 'Onafhankelijkheid',
    h1: 'Onafhankelijkheidsverklaring'
  },
  {
    slug: 'affiliate-transparantie',
    title: 'Affiliate-transparantie en disclosures',
    description: 'Hoe STIHLDecoder.nl met affiliateprogramma’s omgaat, wie de verkoper is en waarom commerciële links de technische inhoud niet sturen.',
    navLabel: 'Affiliate-transparantie',
    h1: 'Affiliate-transparantie en disclosures'
  },
  {
    slug: 'correcties',
    title: 'Correcties en feedback melden',
    description: 'Meld een fout in model-, onderdeel- of brongegevens en lees wat er met een correctiemelding gebeurt.',
    navLabel: 'Correcties',
    h1: 'Correcties en feedback melden'
  }
];

const PAGE_BY_SLUG = new Map(AUTHORITY_PAGES.map((page) => [page.slug, page]));

function card(title, bodyHtml, headingLevel = 'h2') {
  const headingTag = headingLevel === 'h3' ? 'h3' : 'h2';
  const headingClass = headingLevel === 'h3'
    ? 'text-base font-bold text-white'
    : 'text-xl font-bold text-white flex items-center gap-2';
  return `
    <article class="bg-gray-900 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
      <${headingTag} class="${headingClass}">
        <span>${title}</span>
      </${headingTag}>
      ${bodyHtml}
    </article>
  `.trim();
}

function list(items) {
  return `
    <ul class="list-disc list-inside space-y-1.5 text-sm text-gray-300">
      ${items.map((item) => `<li>${item}</li>`).join('\n      ')}
    </ul>
  `.trim();
}

function paragraph(text, className = 'text-sm text-gray-300 leading-relaxed') {
  return `<p class="${className}">${text}</p>`;
}

function renderFeedbackForm({ defaultType = 'vraag', heading = 'Feedbackformulier' } = {}) {
  const typeOptions = [
    ['vraag', 'Vraag over de inhoud'],
    ['correctie', 'Correctie of foutmelding'],
    ['overig', 'Overig']
  ];

  return `
    <form data-feedback-form data-default-type="${defaultType}" class="space-y-3 text-sm" novalidate>
      <p class="text-xs text-gray-400">Velden met een * zijn verplicht. Uw bericht wordt opgeslagen zodat het beoordeeld kan worden.</p>
      <div class="space-y-1.5">
        <label for="feedback-type-${defaultType}" class="block text-xs font-semibold text-gray-300">Soort melding *</label>
        <select id="feedback-type-${defaultType}" name="type" required class="w-full bg-gray-950 border border-gray-700 rounded-xl px-3.5 py-3 text-white text-sm focus:outline-none focus:border-orange-500 min-h-[48px]">
          ${typeOptions.map(([value, label]) => `<option value="${value}"${value === defaultType ? ' selected' : ''}>${label}</option>`).join('\n          ')}
        </select>
      </div>
      <div class="space-y-1.5">
        <label for="feedback-message-${defaultType}" class="block text-xs font-semibold text-gray-300">Uw bericht *</label>
        <textarea id="feedback-message-${defaultType}" name="message" rows="5" required maxlength="4000" placeholder="Beschrijf de vraag of de geconstateerde fout, inclusief de pagina of het onderdeelnummer waar het om gaat." class="w-full bg-gray-950 border border-gray-700 rounded-xl px-3.5 py-3 text-white placeholder-gray-500 text-sm focus:outline-none focus:border-orange-500"></textarea>
      </div>
      <div class="space-y-1.5">
        <label for="feedback-contact-${defaultType}" class="block text-xs font-semibold text-gray-300">E-mailadres (optioneel)</label>
        <input id="feedback-contact-${defaultType}" name="contact" type="email" maxlength="200" autocomplete="email" placeholder="Alleen als u een reactie wilt ontvangen" class="w-full bg-gray-950 border border-gray-700 rounded-xl px-3.5 py-3 text-white placeholder-gray-500 text-sm focus:outline-none focus:border-orange-500 min-h-[48px]">
      </div>
      <input type="hidden" name="page_url" value="">
      <label class="flex items-start gap-2 text-xs text-gray-300">
        <input type="checkbox" name="consent" required class="mt-0.5 h-4 w-4 rounded border-gray-600 bg-gray-950 text-orange-600 focus:ring-orange-500">
        <span>Ik begrijp dat mijn bericht wordt opgeslagen om het te kunnen beoordelen en dat er geen recht op een reactie of doorlooptijd bestaat. *</span>
      </label>
      <button type="submit" class="inline-flex items-center justify-center bg-orange-600 hover:bg-orange-500 text-white font-bold px-5 py-3 rounded-xl text-xs transition cursor-pointer min-h-[48px]">
        Bericht versturen
      </button>
      <p data-feedback-status role="status" aria-live="polite" class="text-xs text-gray-400"></p>
      <noscript>
        <p class="text-xs text-amber-300">JavaScript staat uit. Het formulier kan dan niet worden verstuurd.</p>
      </noscript>
    </form>
  `.trim();
}

const PAGE_BODIES = {
  over: () => [
    card('Wat STIHLDecoder.nl is', `
      ${paragraph('STIHLDecoder.nl is een onafhankelijke technische naslag voor het controleren van serienummers en onderdeelnummers van STIHL machines, en voor het bekijken van de modeldata die op deze site aan een bron is gekoppeld.')}
      ${paragraph('De site laat per model zien welke gegevens bekend zijn, welke bron daarbij hoort en welke gegevens nog niet zijn bevestigd. Waar een koppeling niet is onderbouwd, wordt dat zichtbaar vermeld in plaats van als vaststaand feit gepresenteerd.')}
      ${list([
        '<strong>Serienummercontrole:</strong> uitleg over de opbouw van serienummers en de plaats op de machine waar het nummer doorgaans staat.',
        '<strong>Onderdeelnummers:</strong> opzoeken van 11-cijferige STIHL-onderdeelnummers en 4-cijferige serieprefixen en het tonen van de bekende modelkoppelingen.',
        '<strong>Bronstatus:</strong> per model inzicht in de bronsoort, het verificatieniveau en de betrouwbaarheid van de koppeling.'
      ])}
    `),
    card('Wat STIHLDecoder.nl niet is', `
      ${paragraph('Om verkeerde verwachtingen te voorkomen, zijn de grenzen van de site expliciet:')}
      ${list([
        'Geen officiële STIHL-dienst, dealerportaal of klantenservice. STIHLDecoder is niet verbonden aan, gemachtigd door of goedgekeurd door STIHL.',
        'Geen bron van eigendoms- of diefstalgegevens. De site voert geen StopHeling-controle uit en doet geen uitspraak over de herkomst van een individuele machine.',
        'Geen garantie op model, bouwjaar of exacte productiedatum. Een serienummer of gietklok geeft hooguit een indicatie; het typeplaatje en de documentatie van de fabrikant blijven leidend.',
        'Geen vervanging van de officiële onderdelenlijst of werkplaatshandleiding. Controleer onderdeelnummers en uitvoeringen altijd bij de fabrikant of een erkende dealer.'
      ])}
    `),
    card('Hoe de inhoud tot stand komt', `
      ${paragraph('Model- en onderdeelgegevens worden samengesteld uit documentatie en catalogusbronnen en vervolgens per gegeven van een status voorzien. De manier waarop dat gebeurt staat beschreven in de <a href="/methodologie/" class="text-orange-400 hover:text-orange-300 underline">onderzoeksmethodologie</a>, met een overzicht van de gebruikte bronsoorten op de pagina <a href="/bronnen/" class="text-orange-400 hover:text-orange-300 underline">bronnen</a>.')}
      ${paragraph('Wie de inhoud beheert en hoe correcties verlopen, staat op het <a href="/auteur/" class="text-orange-400 hover:text-orange-300 underline">auteursprofiel</a> en de pagina <a href="/correcties/" class="text-orange-400 hover:text-orange-300 underline">correcties</a>.')}
    `),
    card('Onafhankelijkheid en commerciële links', `
      ${paragraph('De site kan via affiliateprogramma’s een commissie ontvangen wanneer u via een link iets koopt. Dat verandert niets aan de technische inhoud of aan de wijze waarop bronnen worden beoordeeld. Zie de <a href="/onafhankelijkheid/" class="text-orange-400 hover:text-orange-300 underline">onafhankelijkheidsverklaring</a> en de <a href="/affiliate-transparantie/" class="text-orange-400 hover:text-orange-300 underline">affiliate-transparantie</a>.')}
    `)
  ],

  contact: () => [
    card('Een bericht sturen', `
      ${paragraph('Gebruik onderstaand formulier voor inhoudelijke vragen, correcties en overige opmerkingen over STIHLDecoder.nl. Vermeld waar mogelijk de pagina, het model of het onderdeelnummer waar uw bericht betrekking op heeft.')}
      ${renderFeedbackForm({ defaultType: 'vraag' })}
    `),
    card('Wat u kunt verwachten', `
      ${list([
        'Berichten worden beoordeeld op inhoud en, bij technische meldingen, naast de gebruikte bron gelegd.',
        'Er is geen reactietermijn en geen garantie op een antwoord. Laat daarom alleen een e-mailadres achter als u een reactie wilt ontvangen.',
        'Commerciële vragen, affiliatevragen en privacyverzoeken lopen via dezelfde route en worden op dezelfde manier behandeld.',
        'Verzoeken over persoonsgegevens worden afgehandeld volgens het <a href="/privacy/" class="text-orange-400 hover:text-orange-300 underline">privacy- en cookiebeleid</a>.'
      ])}
      ${paragraph('Deel geen volledige serienummers van machines van derden, geen foto’s van typeplaatjes met persoonsgegevens en geen betaalgegevens in het formulier.', 'text-xs text-gray-400 leading-relaxed')}
    `),
    card('Geen officiële STIHL-support', `
      ${paragraph('Dit formulier bereikt alleen STIHLDecoder.nl. Het is geen kanaal naar STIHL of naar een dealer. Voor garantie, onderdelenlevering of reparatie door een erkend bedrijf dient u zich tot de fabrikant of een dealer te wenden.')}
    `)
  ],

  methodologie: () => [
    card('Doel van de methodologie', `
      ${paragraph('Deze pagina legt uit hoe model- en onderdeelgegevens op STIHLDecoder.nl tot stand komen, welke rol bronnen spelen en wat de statuslabels betekenen. Het doel is dat u kunt zien waarop een bewering rust voordat u er een aankoop of reparatie op baseert.')}
    `),
    card('Bronsoorten', `
      ${paragraph('Per gegeven wordt vastgelegd uit welke soort bron het afkomstig is. De belangrijkste categorieën:')}
      ${list([
        '<strong>STIHL-documentatie:</strong> werkplaatshandboeken, serie- of familiehandboeken en onderdelenlijsten (illustrated parts lists) van de fabrikant.',
        '<strong>Machinegebonden kenmerken:</strong> het fabriekstypeplaatje en de gietklok (maand- en jaarstempel) op gegoten onderdelen.',
        '<strong>Externe catalogus- en handelaarsbronnen:</strong> product- en onderdelencatalogi van fabrikanten, distributeurs en marktplaatsen, gebruikt als aanvulling of als controle op een koppeling.',
        '<strong>Repositorysporen:</strong> eerder verzamelde en bewaarde documentatie en notities, met behoud van de oorspronkelijke bronaanduiding.'
      ])}
      ${paragraph('Een document van de fabrikant kan aantonen dat een onderdeel bij een machine hoort. Het toont niet automatisch de identiteit aan van een willekeurig product dat bij een externe webshop wordt aangeboden. Die twee soorten bewijs worden daarom apart beoordeeld.')}
    `),
    card('Wat “bevestigde compatibiliteit” betekent', `
      ${paragraph('De site hanteert de formulering <strong>bevestigde compatibiliteit</strong>. Daarmee wordt bedoeld dat de koppeling tussen een onderdeel en een machine of model op basis van de genoemde bron is onderbouwd. Er wordt nooit “gegarandeerd passend op” geclaimd, omdat pasmontage, uitvoeringsvarianten en modeljaren in de praktijk kunnen afwijken.')}
      ${paragraph('Controleer daarom altijd het onderdeelnummer en de machine-uitvoering voordat u bestelt. Bij twijfel is de officiële onderdelenlijst of een erkende dealer leidend.')}
    `),
    card('Statuslabels in gewone taal', `
      ${list([
        '<strong>ACTIVE:</strong> een aanbieding die na controle als actief en toonbaar is aangemerkt, binnen de geldende voorwaarden van het bijbehorende programma.',
        '<strong>VERIFIED:</strong> een koppeling die de technische en de productcontrole heeft doorstaan.',
        '<strong>VERIFIED_WITH_INDEPENDENT_ASIN_EVIDENCE:</strong> een koppeling waarbij de identiteit van het aangeboden product aanvullend met een externe bron is onderbouwd.',
        '<strong>PART_COMPATIBILITY_ONLY:</strong> de pasvorm van het onderdeel is onderbouwd, maar de identiteit van het specifieke aangeboden product niet.',
        '<strong>ASIN_IDENTITY_UNVERIFIED:</strong> de productidentiteit is nog niet onafhankelijk bevestigd; de koppeling wordt niet als bewezen gepresenteerd.',
        '<strong>CONFLICTING_EVIDENCE:</strong> bronnen spreken elkaar tegen; de koppeling wordt niet als bevestigd getoond.',
        '<strong>INCORRECT_MATCH_CONFIRMED:</strong> de koppeling is als onjuist vastgesteld en wordt niet gebruikt.'
      ])}
      ${paragraph('Een status is een momentopname. Wanneer nieuwe of betere documentatie beschikbaar komt, kan een status wijzigen. Er wordt geen wijzigingsgeschiedenis verzonnen of gereconstrueerd.')}
    `),
    card('Wat niet wordt geclaimd', `
      ${list([
        'Geen bouwjaar op basis van een serienummer alleen; serienummers geven hooguit een indicatie van een productiereeks.',
        'Geen volledigheid: van veel modellen ontbreken nog modelspecifieke primaire documenten of paginaniveau-verwijzingen.',
        'Geen goedkeuring door STIHL. Zie de <a href="/onafhankelijkheid/" class="text-orange-400 hover:text-orange-300 underline">onafhankelijkheidsverklaring</a>.'
      ])}
      ${paragraph('Een gevonden fout of ontbrekende bron kunt u melden via <a href="/correcties/" class="text-orange-400 hover:text-orange-300 underline">correcties</a>.')}
    `)
  ],

  bronnen: () => [
    card('Welke bronnen worden gebruikt', `
      ${paragraph('De technische inhoud is opgebouwd uit documentatie en catalogusgegevens. Hieronder staan de brontypes die in de data worden onderscheiden, met de rol die ze spelen.')}
      ${list([
        '<strong>Werkplaats- en seriehandboeken:</strong> technische specificaties en procedures voor een model of model familie.',
        '<strong>Onderdelenlijsten (IPL):</strong> onderdeelnummers, posities en de koppeling tussen onderdeel en machine.',
        '<strong>Typeplaatje en gietklok:</strong> machinegebonden kenmerken die op de machine zelf staan.',
        '<strong>Externe catalogus- en handelaarsbronnen:</strong> controle van merk, onderdeelnummer en uitvoering bij een aanbieder.',
        '<strong>Eerdere repositorysporen:</strong> bewaarde documentatie met de oorspronkelijke bronaanduiding.'
      ])}
    `),
    card('Zichtbare bronstatus per model', `
      ${paragraph('Elke modelpagina toont de bronsoort, het verificatieniveau en de betrouwbaarheid zoals die in de data zijn vastgelegd. Ontbreekt een gegeven of een modelspecifieke bron, dan wordt dat vermeld. Zo ziet u direct of een specificatie op een primaire bron rust of nog niet is bevestigd.')}
      ${paragraph('Een goed startpunt is de <a href="/onderdeelnummer/" class="text-orange-400 hover:text-orange-300 underline">onderdeelnummers-gids</a> of de gids <a href="/gidsen/serienummer-locaties/" class="text-orange-400 hover:text-orange-300 underline">waar het serienummer staat</a>. Van daaruit linkt elke pagina naar de bijbehorende modellen.')}
    `),
    card('Hoe u een bron controleert', `
      ${list([
        'Open de modelpagina en bekijk het blok met bron- en verificatiegegevens.',
        'Vergelijk het onderdeelnummer of de specificatie met de officiële onderdelenlijst of handleiding van de fabrikant.',
        'Wijkt de informatie af, meld dit via <a href="/correcties/" class="text-orange-400 hover:text-orange-300 underline">correcties</a> met de bron die u gebruikt heeft.',
        'Bij commerciële aanbiedingen: controleer op de productpagina van de verkoper merk, onderdeelnummer en uitvoering voordat u bestelt.'
      ])}
      ${paragraph('De wijze waarop bronnen worden gewogen staat in de <a href="/methodologie/" class="text-orange-400 hover:text-orange-300 underline">onderzoeksmethodologie</a>.')}
    `),
    card('Wat u hier niet vindt', `
      ${paragraph('Er worden geen documentnummers, paginanummers of interne bestandspaden getoond die niet daadwerkelijk aan een gegeven zijn gekoppeld. Ontbreekt een paginaniveau-verwijzing, dan staat dat er als zodanig bij.')}
    `)
  ],

  auteur: () => [
    card('Wie de inhoud beheert', `
      ${paragraph('<strong>Gellius Snippe</strong> beheert en onderhoudt de technische inhoud van STIHLDecoder.nl en de bronverificatie daarvan. De praktijkachtergrond ligt in de reparatie en verkoop van gemotoriseerde tuinmachines.')}
      ${paragraph('Die achtergrond wordt gebruikt om te beoordelen welke gegevens relevant zijn voor diagnose en onderdelenkeuze, en om te herkennen wanneer een bewering in de documentatie niet bij de praktijk past. Er worden op deze pagina geen diploma’s, certificaten, lidmaatschappen of werkgevers genoemd die niet zijn vast te leggen.')}
    `),
    card('Verantwoordelijkheid', `
      ${list([
        'Samenstellen en bijwerken van model- en onderdeelinformatie, inclusief de zichtbare bronstatus.',
        'Beoordelen van correctiemeldingen en het aanpassen of gemotiveerd afwijzen daarvan.',
        'Bewaken dat formuleringen als “bevestigde compatibiliteit” alleen worden gebruikt wanneer daar een bron tegenover staat.',
        'Bewaken dat commerciële links de technische inhoud niet sturen.'
      ])}
      ${paragraph('De redactionele uitgangspunten staan in de <a href="/onafhankelijkheid/" class="text-orange-400 hover:text-orange-300 underline">onafhankelijkheidsverklaring</a> en de <a href="/methodologie/" class="text-orange-400 hover:text-orange-300 underline">onderzoeksmethodologie</a>.')}
    `),
    card('Contact over de inhoud', `
      ${paragraph('Vragen over een specifieke pagina, of een vermoeden van een fout, kunt u melden via <a href="/correcties/" class="text-orange-400 hover:text-orange-300 underline">correcties</a>. Vermeld daarbij de pagina en, indien beschikbaar, de bron die u heeft geraadpleegd.')}
    `)
  ],

  onafhankelijkheid: () => [
    card('Geen officiële STIHL-verbinding', `
      ${paragraph('STIHLDecoder.nl is een onafhankelijke publicatie. De site is niet verbonden aan, gemachtigd door of goedgekeurd door ANDREAS STIHL AG &amp; Co. KG of een van haar dochterondernemingen. Er is geen sponsoring, geen dealerschap en geen goedkeuring van inhoud door STIHL.')}
      ${paragraph('Alle merk- en modelnamen zijn eigendom van de respectieve merkhouders en worden uitsluitend gebruikt om machines en onderdelen te identificeren.')}
    `),
    card('Redactionele onafhankelijkheid', `
      ${paragraph('De technische inhoud wordt beoordeeld op basis van documentatie en catalogusgegevens, niet op basis van commerciële beschikbaarheid. Een onderdeel of model komt niet in een gunstiger status terecht omdat er een aanbieding voor bestaat, en een ontbrekende aanbieding leidt niet tot het verlagen van een status.')}
      ${list([
        'Specificaties en statuslabels worden alleen gewijzigd op basis van bronnen of een beoordeelde correctie.',
        'Commerciële secties zijn herkenbaar als zodanig en staan los van de technische beoordeling.',
        'Bij een conflict tussen een commerciële titel en de technische gegevens is de technische bron leidend.'
      ])}
    `),
    card('Hoe u dit kunt controleren', `
      ${paragraph('Per model staat de bronstatus zichtbaar op de pagina. De wijze van beoordelen staat in de <a href="/methodologie/" class="text-orange-400 hover:text-orange-300 underline">onderzoeksmethodologie</a>, het bronsoortenoverzicht op <a href="/bronnen/" class="text-orange-400 hover:text-orange-300 underline">bronnen</a>. Commerciële transparantie staat op <a href="/affiliate-transparantie/" class="text-orange-400 hover:text-orange-300 underline">affiliate-transparantie</a>.')}
    `)
  ],

  'affiliate-transparantie': () => [
    card('Waarom deze pagina bestaat', `
      ${paragraph('Op STIHLDecoder.nl kunnen links naar webshops voorkomen waarmee de site een commissie kan verdienen. Deze pagina legt uit hoe dat werkt, zodat u kunt beoordelen wat u ziet.')}
      ${paragraph('De site neemt deel aan affiliateprogramma’s, waaronder het Amazon Associates-programma en het eBay Partner Network. Via dergelijke programma’s kan een commissie worden ontvangen wanneer u na een doorklik een aankoop doet.')}
    `),
    card('Officiële partnervermelding', `
      <div class="p-4 rounded-xl bg-orange-500/10 border border-orange-500/30 text-amber-200 text-xs space-y-2">
        <p class="font-bold text-orange-400 text-sm">Amazon-partnerverklaring</p>
        <p class="font-mono text-white text-xs">"${AMAZON_ASSOCIATES_DISCLOSURE_EN}"</p>
        <p class="text-gray-300 text-2xs">Nederlands: "${AMAZON_ASSOCIATES_DISCLOSURE_NL}"</p>
      </div>
      ${paragraph(AFFILIATE_DISCLOSURE_TEXT)}
      ${paragraph(AFFILIATE_INDEPENDENCE_TEXT)}
    `),
    card('Wie de verkoper is', `
      ${paragraph('Wanneer u doorklikt naar een webshop, sluit u een overeenkomst met die webshop of met de daar genoemde verkoper. STIHLDecoder.nl is geen verkoper, geen tussenpersoon en geen partij bij die overeenkomst. Prijzen, voorraad, verzendkosten, levertijd en retourvoorwaarden staan op de pagina van de verkoper en kunnen afwijken van wat op deze site wordt genoemd.')}
      ${paragraph('Bij een aanbieding wordt de verkoper vermeld wanneer die bekend is. Controleer altijd op de productpagina van de verkoper welke partij daadwerkelijk levert.')}
    `),
    card('Wat niet op deze site staat', `
      ${list([
        'Geen zelfbedachte prijzen, voorraadhoeveelheden, beoordelingen of sterren.',
        'Geen claim dat een aanbieding de goedkoopste of beste is.',
        'Geen voorstelling dat een commerciële status iets zegt over de technische kwaliteit van een onderdeel.',
        'Geen goedkeuring door STIHL; zie de <a href="/onafhankelijkheid/" class="text-orange-400 hover:text-orange-300 underline">onafhankelijkheidsverklaring</a>.'
      ])}
      ${paragraph('Originele onderdelen en aftermarket-vervangingsonderdelen worden onderscheiden. ' + OEM_AFTERMARKET_NOTICE)}
    `),
    card('Meer informatie', `
      ${paragraph('Hoe gegevens en cookies worden verwerkt staat in het <a href="/privacy/" class="text-orange-400 hover:text-orange-300 underline">privacy- en cookiebeleid</a>. Vragen over commerciële vermeldingen kunt u stellen via <a href="/contact/" class="text-orange-400 hover:text-orange-300 underline">contact</a>.')}
    `)
  ],

  correcties: () => [
    card('Een fout melden', `
      ${paragraph('Klopt een onderdeelnummer, modelgegeven, bronstatus of formulering niet? Meld het via onderstaand formulier. Hoe specifieker de melding, hoe sneller deze te beoordelen is: noem de pagina, het model of het onderdeelnummer en de bron die u heeft geraadpleegd.')}
      ${renderFeedbackForm({ defaultType: 'correctie' })}
    `),
    card('Wat er met een melding gebeurt', `
      ${list([
        'De melding wordt naast de gebruikte bron gelegd: klopt de bron, is de bron verkeerd geïnterpreteerd, of ontbreekt een bron?',
        'Klopt de melding, dan wordt het gegeven of de tekst aangepast en waar nodig de bronstatus bijgewerkt.',
        'Klopt de melding niet, dan wordt dat gemotiveerd afgewezen op basis van de bron die is gebruikt.',
        'Een correctie kan een status verlagen of verhogen; beide richtingen zijn mogelijk en worden niet verhuld.'
      ])}
      ${paragraph('Er wordt geen wijzigingsgeschiedenis gepresenteerd die niet daadwerkelijk is vastgelegd. Zolang een correctie niet is beoordeeld, blijft de bestaande bronstatus staan.')}
    `),
    card('Geen officiële klachtenprocedure', `
      ${paragraph('Een melding via deze pagina is geen garantieclaim, klachtprocedure of juridisch verzoek aan STIHL. Voor formele klachten over een product of aankoop dient u zich tot de verkoper of de fabrikant te wenden.')}
    `)
  ]
};

function renderPageContent(slug) {
  const builder = PAGE_BODIES[slug];
  if (!builder) return '';
  return builder().join('\n\n');
}

function renderAuthorityFooter(origin) {
  const links = AUTHORITY_PAGES.map((page) => (
    `<a href="${origin}/${page.slug}/" class="text-orange-400 hover:text-orange-300 underline">${page.navLabel}</a>`
  )).join('\n        <span class="text-gray-700">·</span>\n        ');

  return `
  <footer class="border-t border-gray-800 bg-gray-950 py-8 text-center text-xs text-gray-500 mt-12">
    <div class="max-w-6xl mx-auto px-4 space-y-3">
      <p class="font-medium text-gray-400">STIHLDecoder.nl — onafhankelijke STIHL machine-identificatie</p>
      <nav aria-label="Over STIHLDecoder" class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-2xs">
        ${links}
        <span class="text-gray-700">·</span>
        <a href="/privacy/" class="text-orange-400 hover:text-orange-300 underline">Privacy &amp; cookies</a>
      </nav>
      <p class="max-w-3xl mx-auto text-gray-500 text-2xs leading-relaxed">
        <strong>Disclaimer:</strong> STIHLDecoder.nl is een onafhankelijk informatief hulpmiddel. Niet verbonden aan, gemachtigd door of goedgekeurd door ANDREAS STIHL AG &amp; Co. KG. Alle merk- en modelnamen zijn eigendom van de respectieve merkhouders.
      </p>
      <p class="text-2xs text-gray-500">Pagina's ingesteld en beoordeeld op ${REVIEW_DATE_LABEL}.</p>
    </div>
  </footer>`;
}

const FEEDBACK_FORM_SCRIPT = `
    (function () {
      var forms = document.querySelectorAll('form[data-feedback-form]');
      if (!forms.length) return;

      forms.forEach(function (form) {
        var pageUrlField = form.querySelector('input[name="page_url"]');
        if (pageUrlField) pageUrlField.value = window.location.href;

        form.addEventListener('submit', function (event) {
          event.preventDefault();
          var status = form.querySelector('[data-feedback-status]');
          var button = form.querySelector('button[type="submit"]');
          var data = new FormData(form);
          var payload = {
            type: (data.get('type') || form.getAttribute('data-default-type') || 'vraag').toString(),
            message: (data.get('message') || '').toString().trim(),
            contact: (data.get('contact') || '').toString().trim(),
            page_url: (data.get('page_url') || '').toString(),
            consent: data.get('consent') === 'on'
          };

          if (!payload.consent) {
            if (status) status.textContent = 'Vink de toestemmingsverklaring aan om het bericht te kunnen versturen.';
            return;
          }
          if (!payload.message) {
            if (status) status.textContent = 'Vul een bericht in.';
            return;
          }

          if (status) status.textContent = 'Bezig met versturen...';
          if (button) button.disabled = true;

          fetch('/api/v1/feedback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).then(function (response) {
            return response.json().catch(function () { return {}; }).then(function (body) {
              return { ok: response.ok, body: body };
            });
          }).then(function (result) {
            if (status) {
              status.textContent = result.ok
                ? 'Bedankt, uw bericht is opgeslagen. Er is geen reactietermijn en geen garantie op een antwoord.'
                : 'Versturen is niet gelukt: ' + ((result.body && result.body.error) || 'onbekende fout') + '. Probeer het later opnieuw.';
            }
            if (result.ok) form.reset();
          }).catch(function () {
            if (status) status.textContent = 'Versturen is niet gelukt door een netwerkfout. Probeer het later opnieuw.';
          }).finally(function () {
            if (button) button.disabled = false;
          });
        });
      });
    })();
`;

/**
 * Renders one authority page as a complete HTML document.
 * @param {string} slug One of AUTHORITY_PAGES[].slug
 * @param {{ origin?: string, jsonLd?: object }} [options]
 * @returns {string} full HTML document
 */
export function renderAuthorityPageHtml(slug, options = {}) {
  const origin = options.origin || PRIMARY_ORIGIN;
  const page = PAGE_BY_SLUG.get(slug);
  if (!page) {
    throw new Error(`Unknown authority page slug: ${slug}`);
  }

  const canonicalUrl = `${origin}/${page.slug}/`;
  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: page.navLabel, url: `/${page.slug}/` }
  ];

  const seoMetaHtml = renderSeoMeta({
    title: page.title,
    description: page.description,
    canonicalUrl,
    ogType: 'article',
    jsonLdData: options.jsonLd,
    robotsContent: 'index, follow'
  });

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div>
          <span class="text-xl font-bold tracking-tight text-white flex items-center gap-2">
            STIHL Decoder
            <span class="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">Over &amp; verantwoording</span>
          </span>
          <p class="text-xs text-gray-400">Onafhankelijke technische naslag</p>
        </div>
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Home</a>
    </div>
  </header>

  <main id="main-content" class="max-w-4xl mx-auto px-4 py-8 flex-1 w-full space-y-8">
    ${renderBreadcrumbsHtml(breadcrumbs)}

    <header class="space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">
          ${page.navLabel}
        </span>
        <span class="text-xs text-gray-400">Laatst bijgewerkt: ${REVIEW_DATE_LABEL}</span>
      </div>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        ${page.h1 || page.navLabel}
      </h1>
      <p class="text-sm text-gray-300 leading-relaxed max-w-3xl">
        ${page.description}
      </p>
    </header>

    ${renderPageContent(page.slug)}
  </main>

  ${renderAuthorityFooter(origin)}

  <script>
${FEEDBACK_FORM_SCRIPT}
  </script>
</body>
</html>`;
}
