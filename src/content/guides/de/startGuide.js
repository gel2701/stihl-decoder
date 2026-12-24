/**
 * German start-problem guide content (Störungssuche Motorsäge).
 * Based on public STIHL instruction manuals and the same safe technical
 * boundaries as the Dutch guide. No workshop measurements are claimed.
 */

export const DE_START_GUIDE_PATH = '/de/ratgeber/stihl-motorsaege-springt-nicht-an/';
export const DE_START_GUIDE_NEUTRAL_PATH = '/gidsen/stihl-kettingzaag-start-niet/';

export const deStartGuide = Object.freeze({
  path: DE_START_GUIDE_PATH,
  neutralPath: DE_START_GUIDE_NEUTRAL_PATH,
  title: 'STIHL Motorsäge springt nicht an? Ursachen & Diagnose',
  metaDescription: 'STIHL Motorsäge springt nicht an, kalt oder warm, oder geht sofort aus? Nutze die interaktive Diagnosehilfe mit sechs sicheren Prüfungen: Kraftstoff, Luftfilter, Zündkerze, Auspuff, Kompression und Kraftstoffzufuhr.',
  lastReviewed: '2026-12-24',
  shortAnswer: 'Wenn eine STIHL Motorsäge nicht anspringt, prüfe zuerst die Startprozedur laut Anleitung, den Kraftstoff, den Luftfilter und die Zündkerze. Erst danach folgen Kraftstoffzufuhr, Auspuff und Kompression. M-Tronic (C-M) und STIHL Injection (MS 500i) haben abweichende Start- und Diagnoseverfahren; an Elektronik, Auspuff, Funkenfänger oder Motor wird nicht selbst gearbeitet.',
  safetyBoundaries: [
    'Selbst prüfen: Kraftstoffstand, Tankdeckel und Belüftung, Luftfilter, Zündkerze bei ausgeschaltetem und kaltem Motor, sichtbare Schläuche, Auspufföffnung von außen und den Widerstand am Startseil.',
    'Nicht selbst: Zündfunken-Test mit loser Zündkerze am Motorgehäuse, Kompressionsmessung über die Zündkerzenbohrung, Öffnen des Motors, Entfernen oder Verändern von Auspuff oder Funkenfänger, Drehen an H/L-Einstellschrauben ohne Vorgabe und Messgerät, Start mit Startspray oder Ether.',
    'Elektronik (M-Tronic / Injection): Bei M-Tronic (C-M) und STIHL Injection (MS 500i) nicht in Verkabelung oder Steuergerät eingreifen. Störungen werden beim Fachhändler mit dem vorgeschriebenen STIHL-Diagnosesystem geprüft.',
    'Sofort stoppen: bei Kraftstoffgeruch oder Leckage, metallisch schleifenden Geräuschen, blockierendem Starter, fehlender Kompression oder wenn die Motorsäge nach dem Start sofort festläuft.'
  ],
  modelDifferences: [
    {
      title: 'Klassischer Zweitaktmotor mit Vergaser',
      text: 'Choke, Startstellung und gegebenenfalls Primer gehören zur Kaltstartprozedur. Nach dem ersten Zünden wird der Choke gemäß Anleitung zurückgenommen. Bei warmem Motor darf der Choke nicht erneut gesetzt werden. Choke-Bedienung und Startstellung unterscheiden sich je nach Modell und Generation.'
    },
    {
      title: 'M-Tronic (C-M)',
      text: 'Ausführungen mit C-M (M-Tronic) steuern die Kraftstoffdosierung elektronisch und haben keine manuellen H/L-Einstellschrauben am Vergaser. Es gelten die Startprozedur und die Anleitung des konkreten Modells. Elektronische Störungen werden ausschließlich beim Fachhändler mit dem vorgeschriebenen STIHL-Diagnosesystem geprüft.'
    },
    {
      title: 'STIHL Injection (MS 500i)',
      text: 'Die MS 500i mit STIHL Injection hat keinen Vergaser und keinen Choke. Sie besitzt eine manuelle Kraftstoffpumpe und ein Dekompressionsventil. Die genaue Anzahl der Pumpstöße und die Startstellung stehen in der Modellanleitung. Bei leerer oder nicht ansaugender Pumpe nicht wiederholt starten, sondern die Ursache prüfen lassen.'
    },
    {
      title: 'Abweichende Startprozeduren',
      text: 'Manche Ausführungen haben ErgoStart, ein Dekompressionsventil oder eine andere Bedienfolge. Übernehme keine Einstellung aus einem Video blind, auch wenn die Maschine ähnlich aussieht. Maßgeblich sind Typenschild, Modellbezeichnung und die zugehörige Anleitung.'
    }
  ],
  dealerWhen: [
    'Die Motorsäge gibt mit einer neuen, korrekten Zündkerze keinen Zündfunken.',
    'Der Start ist trotz frischem Kraftstoff und sauberem Luftfilter mehrfach nicht möglich oder der Motor säuft wiederholt ab.',
    'Es gibt eine sichtbare Kraftstoffleckage, einen starken Kraftstoffgeruch oder eine beschädigte Kraftstoffleitung.',
    'Das Startseil zieht ohne Widerstand durch, blockiert oder es ist ein metallisch schleifendes Geräusch zu hören.',
    'Die Motorsäge geht trotz korrekter Startprozedur und sauberem Luftfilter immer sofort aus oder die Kette läuft im Leerlauf mit.',
    'Eine M-Tronic- oder STIHL-Injection-Störung wird vermutet.'
  ],
  sourcesNote: 'Diese Seite stützt sich auf öffentlich verfügbare STIHL-Bedienungsanleitungen, insbesondere STIHL 026 (0458-133-3021), STIHL MS 261 / MS 261 C-M (0458-573-8621-D) und STIHL MS 170 / MS 180 (0458-207-8321-B), sowie auf allgemeine Herstellerhinweise zu M-Tronic und STIHL Injection. Es wurden keine eigenen Werkstattmessungen durchgeführt. Abweichungen je Modell, Baujahr und Ausführung sind möglich; die Anleitung deiner Maschine ist maßgeblich. STIHLDecoder ist ein unabhängiges Informationsangebot und nicht mit ANDREAS STIHL AG & Co. KG verbunden.',
  videoNote: 'Die beiden Videos von STIHLDecoder enthalten niederländische Bildschirmtexte. Sie zeigen die Kalt- und Warmstartprozedur sowie sechs häufige Ursachen von Startproblemen. Sie ersetzen keine modellspezifische Anleitung.',
  affiliateNote: 'Hinweis: Einige Links zu Ersatzteilen und Angeboten sind Affiliate-Links. Wenn du über einen solchen Link kaufst, kann STIHLDecoder eine Provision erhalten. Für dich ändert sich der Preis nicht. Wir zeigen nur Teile, die für das ausgewählte Modell im nachweislich passenden Katalog hinterlegt sind.',
  faq: [
    {
      question: 'Warum springt meine STIHL Motorsäge kalt nicht an?',
      answer: 'Prüfe zuerst, ob der Stoppschalter nicht auf 0 steht, und folge dann der Kaltstartprozedur aus der Anleitung deines Modells. Verwende frischen Kraftstoff mit der vorgeschriebenen Mischung, prüfe den Luftfilter und entferne eine nasse oder beschädigte Zündkerze. Ziehe nicht weiter bei gesetztem Choke, nachdem der Motor bereits erstmals gezündet hat.'
    },
    {
      question: 'Warum springt meine STIHL Motorsäge warm nicht an?',
      answer: 'Bei warmem Motor wird der Choke nicht erneut gesetzt; sonst säuft die Motorsäge ab. Folge der Warmstartprozedur aus der Anleitung. Häufig spielen auch ein verschmutzter Luftfilter, eine warmebedingte Störung der Kraftstoffzufuhr oder eine Zündkerze mit falschem Elektrodenbild eine Rolle. Lass die Motorsäge abkühlen und starte nach der vorgeschriebenen Prozedur.'
    },
    {
      question: 'Was tun, wenn die STIHL Motorsäge keinen Kraftstoff bekommt?',
      answer: 'Kontrolliere zuerst, ob frischer Kraftstoff im Tank ist und Tankdeckel sowie Belüftung laut Anleitung richtig sitzen. Ein verstopfter Kraftstofffilter oder Saugkopf, poröse Kraftstoffschläuche oder ein Vergaserproblem können die Zufuhr behindern. Drehe nicht blind an den H/L-Einstellschrauben und lass eine Kraftstoffleckage sofort vom Fachhändler beheben.'
    },
    {
      question: 'Was tun, wenn kein Zündfunke vorhanden ist?',
      answer: 'Prüfe die Zündkerze bei ausgeschaltetem, kaltem Motor auf Nässe, Ruß, verbrannte oder beschädigte Elektroden und ersetze sie durch genau den Typ aus der Anleitung. Führe niemals einen Zündfunken-Test mit einer losen Zündkerze am Motorgehäuse durch. Bleibt der Funke mit einer neuen, korrekten Zündkerze aus, lass Zündkerzenstecker, Kabelbaum und Zündmodul vom Fachhändler prüfen.'
    },
    {
      question: 'Warum geht die STIHL Motorsäge nach dem Start sofort aus?',
      answer: 'Kontrolliere, ob der Choke nicht zu lange gesetzt bleibt, ob der Luftfilter sauber ist und ob die Leerlaufeinstellung laut Anleitung passt. Bleibt der Motor sofort stehen oder läuft die Kette im Leerlauf mit, stoppe die Maschine und lass Kraftstoffzufuhr und Kupplung vom Fachhändler prüfen.'
    },
    {
      question: 'Hat eine STIHL Motorsäge mit M-Tronic andere Einstellschrauben?',
      answer: 'Nein. Ausführungen mit M-Tronic (C-M) haben keine manuellen H/L-Einstellschrauben am Vergaser. Die Kraftstoffdosierung wird elektronisch geregelt. Bei Start- oder Regelproblemen ist die Diagnose beim Fachhändler mit dem vorgeschriebenen STIHL-Diagnosesystem erforderlich.'
    },
    {
      question: 'Was ist bei der STIHL MS 500i mit STIHL Injection anders?',
      answer: 'Die MS 500i hat keinen Vergaser und keinen Choke, sondern STIHL Injection mit einer manuellen Kraftstoffpumpe und einem Dekompressionsventil. Folge der Startprozedur und der angegebenen Anzahl der Pumpstöße aus der Anleitung. Bei einer Störung der Einspritzung oder einer nicht ansaugenden Pumpe ist der Fachhändler zuständig.'
    }
  ]
});
