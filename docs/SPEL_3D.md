# Spelet: 3D, uppdrag och poäng

Lastsimulatorn är ett 3D-spel ovanpå samma fysikmotor och regelverk som planeringsverktyget. Grafiken räknar aldrig
själv: allt som visas kommer från `analyze()`. Samma krav gäller som för resten av appen:

* Uppgifterna är verifierade, beräknade, uppskattade eller okända.
* Saknade uppgifter ger "kan inte fastställas".
* Spelet ersätter inte vägning.

Spelet är ett eget koncept med egen grafik. Det bygger inte på något befintligt spel.

## Läget i dag (v0.10 – realism)

**Bara 3D.** Scenen fyller fönstret och HUD:en ligger ovanpå:

* raden med beräknade axeltryck högst upp
* uppdragsrutan till vänster, med risken vid vägning
* detaljpanelen till höger, som döljs med D
* verktygsraden nederst

### Så går lastningen till

* **Bilen står backad mot en lastkaj.** Kajen har skärmtak, kajbuffertar och en lastbrygga i durkplåt med en läpp
  som vilar på skåpets golv. Bakdörrarna står uppslagna 270° mot sidorna. Godset står uppställt på kajen.
* **Pallyft bakifrån.** När du släpper en pall i skåpet kör en elektrisk pallyft den dit, från kajen över bryggan
  och in genom bakdörrarna.
  * Pallen kan bara placeras där den har fri väg från öppningen, så lasten byggs framifrån och bakåt.
  * Blockeras vägen blir korridoren röd och hindren markeras. Meddelandet säger vilka pallar som står i vägen.
  * Samma regel gäller när en pall ska ut. Regeln finns i `src/game/access.ts` och är testad i
    `tests/access.test.ts`.
* **Öppningarna kommer från fordonsprofilen.** CMO123 har verifierad öppningsbar vänstersida. Den används vid
  lossning med truck hos kund utan kaj. I fritt läge kan du välja *Pallyft bakifrån*, *Bak + öppningsbar sida* eller
  *Fri placering* (planering utan åtkomstregel).
* **Lossning stopp för stopp** prövas fysiskt. Vid varje stopp måste stoppets pallar kunna tas ut genom stoppets
  öppning utan att annat gods flyttas. Klickar man på ett stopp i fliken *Lossning* förhandsgranskas bilen, axeltrycken
  och tyngdpunkten efter det stoppet direkt i 3D (v0.28).

### Kontrollvägning – "vågen säger ifrån"

* **Kör iväg** (Enter) stänger dörrarna och fäller ner bryggans läpp. Bilen kör till en axelvåg på gården och
  vägs axel för axel, och en LED-tavla visar varje axel och till sist bruttovikten. Enter, mellanslag eller klick
  hoppar till resultatet.
* **Verkligheten är ett stickprov** inom fordonsdatans dokumenterade osäkerheter: tomvikt per axel, boggins
  fördelning (för CMO123 ett *antagande* vid full last), lastutrymmets läge och varje pall. Det är samma modell som
  osäkerhetsbanden. Vågen kan därför visa något annat än beräkningen, precis som i verkligheten.
* **Risken vid vägning** visas i uppdragsrutan och statuskortet, till exempel *Risk vid vägning: 4 %*. Den är
  andelen stickprov där någon känd gräns överskrids. En last med hela osäkerhetsbandet inom gränserna klarar
  vägningen nästan alltid. "Nära gräns" betyder verklig risk.
* **Överlast vid vägningen underkänner uppdraget.** Resultatet visar vägt mot beräknat per axel, boggi och brutto.
  Det visar också **överlastavgiften enligt lag (1972:435)**, med uträkning. Se [REGLER.md](REGLER.md#överlastavgift-spelets-kontrollvägning).
* I fritt läge gör **Till vågen** samma simulerade vägning.

### Fordonet och scenen

* **Måtten kommer ur registret:**
  * längd, bredd och höjd
  * axelavstånd och bakre överhäng
  * främre överhäng (beräknat: 1 225 mm för CMO123)
  * hjulens diameter, beräknad ur däckdimensionerna (995 mm för 385/55 R22,5, 1 012,5 mm för 315/70 R22,5)
  * dubbelmontage och spårvidd

  Hyttens form och färger är generiska. Se [FORDON_CMO123.md](FORDON_CMO123.md).
* **Skåp med genomskärning:** väggen mot kameran och taket, sett ovanifrån, blir genomskinliga. Det finns
  innerbelysning, bakportal, låsstänger, sidomarkeringsljus, underkörningsskydd, tank och stänklappar.
* **EUR-pallar** byggda av brädor och klossar, med inplastade kartonger och en pallettikett med vikt, namn, stopp
  och streckkod. Godset är mörkare ju tyngre det är, och stoppnumret syns som färgad tejp.
* **Fjädringen är illustrativ, ingen beräknad fjädringsväg:**
  * Framaxeln sjunker med lasten.
  * Boggin har verifierad luftfjädring: den dyker kort när lasten ändras och nivåregleras sedan med ett "pssst".
* **Ljus och miljö:** dagsljus med mjuka skuggor, reflektioner från en miljökarta, asfalt- och betongtexturer, ett
  pallställ och byggnader i bakgrunden. Allt genereras i koden, så inga bildfiler behövs.
* **Kapacitetszoner, tyngdpunkt och skyltar:**
  * Grönt eller rött golv visar var pallens mitt kan stå (`capacityProfile()`).
  * Den orange kulan visar tyngdpunkten.
  * Skyltar med *beräknade* axeltryck vid hjulen.

### Fysik under körningen (v0.11)

* **Längsdynamik** (`src/physics/longitudinal.ts`), med bekväm acceleration högst 1,0 m/s², högsta fart 18 km/h på
  gården och inbromsning med 1,8 m/s²:
  * drivkraft min(η·P/v, μ·N_driv), där effekten P kommer ur registret och N_driv är lastens drivaxeltryck
  * minus rullmotståndet C_rr·m·g
  * η = 0,9, μ = 0,8 och C_rr = 0,007 är *uppskattade* typvärden
* **Lastöverföring:** fysikmotorns kvasistatiska fall (`quasiStatic.ax`) ger axeltrycken under acceleration och
  inbromsning. De visas live som *dynamiskt* axeltryck. Lagens gränser gäller statisk last.
* **Fjädring och krängning:** dämpad svängning med nigning vid inbromsning och efterfjädring vid lastförändring,
  plus krängning ur vänster- och högerlasterna. Rörelserna är illustrativa.

### Lastsäkring, surrning och väglag (v0.13)

**Säkringsfliken (D, Säkring)** följer TSFS 2017:25. Se [REGLER.md](REGLER.md#lastsäkring-tsfs-201725-v013).

* **Krav:** 0,8 g framåt, och 0,5 g bakåt och i sidled. Vid tipprisk gäller 0,6 g i sidled.
* **Förstängning:** en pall är förstängd om kedjan till väggen har högst 15 cm fritt utrymme sammanlagt.
* **Friktion:** tabellen i bilaga 1 finns att välja. Standard är 0,2 (utan intyg).
* **Vägglast per riktning:** jämförs med karossens provkrav enligt EN 12642. Klassen är okänd som standard, och då
  visas "kan inte fastställas".
* **Spärrbalk** bakom sista raden (fritt läge): förstänger bakåt. Kapaciteten anges enligt balkens märkning, annars
  "kan inte fastställas". Balkarna syns i 3D.
* **Grimma framåt** (EN 12195-1 ekv. 35) kan ersätta överfallssurrning framåt och ritas som orange grimband i 3D (v0.25).
* **Diagonalsurrning / direktsurrning** (EN 12195-1, 4 symmetriska diagonalband per kryss) kan väljas i Säkringsfliken och ritas som smaragdgröna kryssband i 3D från lastens övre hörn till surrningspunkterna (v0.35). Fungerar även vid `μ = 0` och beaktar golvöglornas märkta `LC`.
* **Bandplan:** antal överfallssurrningar eller diagonalkryss per rad enligt EN 12195-1. Bocka i *Banden är monterade
  enligt planen* så syns banden i 3D och pallarna märks "surrad".
* **L** visar säkringen i 3D:
  * grönt ✔ = förstängd
  * gult = friktionen räcker
  * rött ! = kräver säkring
  * blått = surrad
* **Provbromsa 0,8 g** och **Provsväng 0,5 g** (K) låter osäkrade pallar glida i 3D. Vid provsvängen kränger skåpet.

**Dynamikfliken** visar:

* väglag (V byter även vädret i scenen)
* start i uppförsbacke, med stödaxeln nere och uppe
* stoppsträcka i plan väg, uppför eller nedför
* inbromsning i kurva (friktionscirkeln) och hjullaster vid samtidig inbromsning och kurva
* högsta fart i kurva, begränsad av sladd, tippning eller osäkrat gods
* tippgräns (stel kropp samt 2-sektions torsionsmodell)
* axeltryck vid inbromsning
* **vattenplaningshastighet `v_p`** per axel (12 mm nytt vs. 2 mm slitet däck vid 6 mm vatten, NASA TN D-2056), **2-DOF vertikal fjädring & ISO 8608 dynamiskt vägslitage** (`f_s`, `f_u`, `DLC`, Eisenmann `D_dyn`), **UNECE R13 bilaga 10 bromskompatibilitet** för kopplat släp (v0.35) samt **däckpunkteringsanalys** (enkelhjul fram A1 vs. dubbelmontage bak A2: sidodrag `kNm`, motstyrning och hjulsänkning, eller *"Kan inte fastställas"* om spårvidd saknas, v0.38)

Väglagets grepp används också när bilen kör till vågen. Friktionstalen för vägbanan är uppskattade.

**Väder:**

* Våt asfalt är mörk och blank, och det regnar.
* Packad snö ger snötäckt gård och snöfall.
* Is är blank.

### Provkörning, 4-DOF-chassi, 2-DOF fjädring, 1-/2-leds 3D-släp, däckpunktering, släpsträckbroms & körprovsbana (v0.19–v0.39)

* **P** (eller knappen **Provkör**) startar en provkörning på den utökade trafikövningsplatsen (300 × 300 m) med smal enrads-topprad, staplad banväljare/målbanner utan överlappning och live-backspegel i nedre vänstra hörnet (v0.39).
  * Styrning: W/↑ gas, S/↓/mellanslag broms, B hjälpbroms (VEB+), **H släpsträckbroms** (Volvo-modulerad sträckbroms på tillkopplat släp med `STRÄCK`-lampa och pekknapp), A/D styr, **Q/Z/M** manuell I-Shift-växling
    (upp / ned / Auto–Manuell), **E** slå av/på ESC/RSP/ASR, **G** mekanisk diffspärr (`≤ 30 km/h`), R backväxel,
    **C** byt körkamera, **X** genomskinligt skåp **och släpskåp** (för att se gods, blå IBC-vätska och släpets 3D-pallar
    röra sig live), **L** lyft/sänk stödaxeln live (fritt läge) och Esc avslutar. Vid kajen styr **T** (eller knappen
    *Lyft*) bilens **underhängda bakgavellyft** (`Inne → Kaj → Mark`, infälld innanför bakändan och fälls in automatiskt vid körning/avfärd).
  * **Kopplingsbara 3D-släp med 2-lednings DUOMATIC & live lastfördelning (v0.31–v0.39):** toppraden låter spelaren koppla
    till 2-axliga centralaxelkärror (**Solo** / **Släp 12 t** / **Släp 18 t**), svenskt **32 t 4-axligt 24 m fullsläp
    (`full32`, ~56 t)** eller **38 t 5-axligt 25,25 m BK4-fullsläp (`full38`, 2-axlig dolly + 3-axlig trippelboggi, 13,6 m
    skåp, ~64 t tågvikt)** samt växla **släpets lastfördelning** (**Mitt / Fram / Bak / Hög TP**), **släpsträckbroms (`Sträck [H]`)** och bromssystem
    (**Släp EBS / fördröjd ventil**). Synliga 3D-pallar inuti släpskåpet (syns med genomsikt `X`) flyttas/staplas i realtid
    och släp-HUD:en visar axelgruppslaster (`Dolly / Trippel` eller `Boggi / Krok S`) samt överlastvarningar, röd/gul
    DUOMATIC-slang, egen släpbromstemperatur med glödande 3D-bromsskivor, 3D-däckbuktning, tryck-/dragkraft i dragstången
    (`kN`), 2-leds `ψ₁/ψ₂`-SVG, RWA, inskärning och backningsknäckning.
  * **2-DOF fjädring, ISO 8608 vägklass, vattenplaning & live däckpunktering (v0.35–v0.39):** i provkörningens topprad
    kan man växla **Väg A / B / C** (ISO 8608-ojämnhet som rör axlar, chassi och 4-punkts hyttfjädring fysiskt),
    **Däck 10 mm / 2 mm** (mönsterdjup) samt **Däck OK / Punka VF / Punka HF / Punka VB / Punka HB** för att utlösa realtidspunktering
    (8,5 bar smäll + gummidunk i ljudmotorn, nedsjunket vobblande 3D-hjul, asymmetriskt girmoment, röd `PUNK`-lampa på
    hyttens 3D-instrumentkluster och rött streckat hjul i 6-hjuls-SVG:n). På `z = +15,5 m` ligger en 76 m lång **6 mm
    vattenbassäng** med gummerade kanter, vattenstänk från alla hjul och varning/rattlättnad vid vattenplaning.
  * **Fysikdrivet 3D-partikelsystem & kollisionsfri logistikterminal (v0.38–v0.39):** ett poolat 1-draw-call-partikelsystem ritar
    vitgrå **däckrök** vid sladd/hjulspinn/ABS, mörkgrå **gummirök** från punkterat däck, blågrå **bromsrök** när
    bromsskivorna på dragbil eller släp passerar `240 °C`, samt last- och kallvädersberoende **avgasplym** från
    avgasröret. På terminalgården kör dessutom en **animerad 3D-motviktstruck** (lastad EUR-pall, snurrande hjul och
    blinkande orange varningsljus), och samtliga terminalbyggnader (`YARD_BUILDINGS`), containrar, staket och skogsridåer
    är placerade verifierat kollisionsfritt från alla 11 provbanor och 25,25 m-ekipage.
  * **Pekskärm på iPad / surfplatta (v0.27–v0.39):** på pekskärmsenheter visas en steglös analog touch-ratt med
    återfjädring samt multitouch-pedaler för styrning (`◀` / `▶`), gas, broms, `VEB+`, `Sträck` (med släp), växel (`D / R` eller
    `↺ Räta upp`) och avslut, så man kan hålla gas/broms och styra mjukt samtidigt. Toppraden har även direktknappar för
    väglag och dygnstid.
  * **Komplett provbana med 12 automatiska körprov & sparade personbästa (v0.29–v1.0.0):** toppraden ger rullande
    snabbstart, sparade lokala personbästa (`stls.trackRecords.v1`) och automatisk mätning/bedömning
    (`src/game/drivingTests.ts`) för **ISO 3888-2 Älgtest**, **0–80 m Bromsprov** (stoppsträcka + bromsvärme `ΔT °C`),
    **Kurvcirkel R 16 m** (270° varv), **5-portars Slalom**, **Backficka B2**, **Isbroms Split-μ**,
    **Vattenplaning 6 mm**, **24 m Rondell & Svepprov**, **Backprov +8 % (80 m)**, **Punkteringsprov 70 km/h**,
    **Hallandsåsen −8 % (200 m)** samt **Släpbackning Kajport B** (`trailer_dock`, 16 m djup Släpficka B3 på `z = −31 m` som automatiskt kopplar släp, lägger i backen och kontrollerar sidofel `≤ 55 cm`, vinkel `≤ 7,5°` och ledvinkel `≤ 65°`), plus tre fysiska vägbulor, fällbara trafikkoner och valbar körbar backlutning (`0 %`, `+8 %`, `+10 %`, `−8 %`).
  * **Ekipagelastning vid Kajport A + B, rullande 3D-cylindrar, Truckläge (`Y`) & grafiskt A4-lastblad (`Ctrl+P`) (v1.0.0):** koppla typsläp vid Kajport B (`Dragbil (Kaj A)` / `Släp (Kaj B)`), se motparten parkerad bredvid med genomskinliga väggar och lastade 3D-kollin, följ `LDM`/EUR i toppraden och skriv ut ett grafiskt A4-lastblad med 2D SVG-ritningar (`Ctrl+P`). Liggande stålcoils, pappersrullar och kabeltrummor visar synliga 3D-klossar/stålvagga och rullar fysiskt i provkörningen om de lämnas oklossade. Tryck **`Y`** för att själv köra 3D-motviktstrucken (3,0 t) eller el-pallyften (2,2 t) på kajen, nedför södra betongrampen till marknivå och fram till CMO123:s öppningsbara vänstersida (`W/S`, `A/D`, `R/F`, `Mellanslag`, `Tab`, `C`).
  * **Fyra körkameror & live 3D-instrumentkluster (v0.25–v0.38):** Följekamera (anpassar avstånd även för 24 m och
    25,25 m BK4 fullsläp, fartberoende synfält), Hyttvy (följer hyttens 4-punkts fjädring och krängning med 3D-interiör,
    animerad ratt, **live 3D-digitalinstrumentkluster** i ~12 Hz med hastighet, varvtal med grönt vridmomentsfält och
    blått VEB+-fält, växel, `Nm`, bromstemp, lufttryck och varningslampor inkl. röd `PUNK`-lampa, animerade vindrutetorkare
    i regn/snö samt live-backspegel), Hjulvy och Ovanifrån.
  * **6-hjuls + släp-telemetri, krängningshorisont, elektroniska lampor och G-kraftscirkel (v0.25–v0.38):** HUD:en
    visar 6-hjuls SVG-chassidiagram med dynamiska hjullaster per sida i ton, 3D-hjullyft och rödmarkering av punkterat hjul,
    1- eller 2-leds släp-SVG (`ψ₁/ψ₂` inkl. trippelboggi-markering för BK4 38 t), axelgruppslaster (`Dolly / Trippel` resp.
    `Boggi / Krok S`), RWA, släpbromstemperatur och kopplingskraft, aktiva lampor för **ABS**, **ASR**, **ESC**, **RSP**,
    **DIFF**, **PUNKA**, **VATTENPLANING** och **SKVALP %**, lufttryck (`bar`), däcktemperatur (`°C`), lutande
    krängningshorisont (`°`) och sladdvinkel `β`, aktuell växel (`D1–D12 / M1–M12 / R`) med RPM-/vridmomentsstapel
    (`rpm · Nm`, grönt fält `950–1 450 rpm`), färdbromstemperatur (`°C`) med fading-varning, SVG-friktionscirkel,
    live-status för förskjutet/tippat gods, fällda koner och uppmätt stoppsträcka.
  * **Realtidsljud (v0.25–v0.38):** syntetiserat motorljud styrt av växellådans verkliga varvtal, turboljud under last,
    VEB+-motorbroms, mekaniskt ABS/ESC-ventilpulsljud, ytberoende sladd-/hjulspinnsljud, vindbrus i storm, lågtryckssummer,
    **8,5 bar däckpunkteringssmäll + gummidunk**, tunga väggslag från glidande gods, fjädringsduns vid gupp, kon-knuff,
    backpip och tryckluftspys vid stopp.
  * **4-DOF-fysik, 2-DOF fjädring, 1-/2-leds släp, däckpunktering, vätskeskvalp & elektroniska stödsystem i realtid (v0.29–v0.38):**
    slipvinklar, lastkänsliga däck, radialbuktning, vattenplaning & däcktermik, realtidspunktering (enkelhjul fram vs.
    dubbelmontage bak med dynamisk bromsförstärkning), fungerande motstyrning vid bakvagnssladd, krängningsresonans vid
    älgtest, varvtalsberoende motorvridmomentskurva, termisk bromsfading på både bil och släp, 2-krets luftsystem +
    DUOMATIC, ESC/RSP/ASR/ABS, Split-μ + diffspärr, axelspecifika gummispår, 3D-rök- & avgaspartiklar, Housner-skvalp i
    halvfulla IBC-tankar (synlig lutande vätska i 3D), tvåvägskopplade centralaxelkärror och 2-leds 24–25,25 m fullsläp
    med live lastfördelning samt osäkrat gods som fysiskt glider, tippar, slår i skåpväggarna och flyttar bilens tyngdpunkt.
    Se [FYSIK.md](FYSIK.md).
* **N** byter mellan dag, kväll och natt. På kväll/natt lyser gatlyktor, kajbelysningen, upplysta byggnadsfönster och
  bilens strålkastare med halvtransparenta ljuskäglor (v0.23–v0.25). Bilen har även klarlack på hytt, skåp och rutor,
  svenska registreringsskyltar ur profilen, ECE 104-reflexband, takmarkeringsljus, **rostfri takljusbåge med 4 HDR-LED-extraljus**,
  **dubbelarmade backspeglar + klass V/VI trottoarspegel**, luftintagssnorkel, dörrhandtag, dimljus, **animerade vindrutetorkare**
  i regn och snö, **rostfri vakuumisolerad LNG-kryotank** med blå LNG-dekal på fordon med verifierad LNG-motor (t.ex. CMO123),
  **infällda EN 12640-golvöglor, sparklister i aluminium och LED-takbelysning** inne i skåpet, **animerad underhängd
  parallellogram-bakgavellyft** (tangent `T` vid kajen) samt bakre dragkoppling när profilen har kopplingsdata.
  Terminalområdet runt kajen har vädertätning och skyddspollare vid porten, svensk **30 km/h + BK4 MAX 64T**-skyltning,
  blå 40-fotscontainer, EUR-pallstaplar, **animerad motviktstruck med varningsljus**, industristaket och nordisk granskog längs horisonten.

### Grafiknivå & PBR-renderingslager (v0.33.0–v0.38.0)

Renderingslagret är isolerat i `src/rendering/` (`GraphicsConfig`, `LightingRig`, `MaterialLibrary`, `AsphaltMaterial`, `PostProcessingPipeline`, `SceneController`) utan beroenden mot fysikmotorn. Välj kvalitetsnivå under Hjälp → Inställningar:

* *Ultra / Hög (`high`):* standard med eget grafikkort. `HalfFloatType`-kompositor med 4× WebGL2-MSAA, skuggkarta 2048 med texel-snapping (`±28 m`), `n8ao` i full upplösning (4 denoise-sampel), selektiv HDR-bloom (`luminanceThreshold: 1,1` – endast aktiva `toneMapped: false`-lyktor och överhettade bromsskivor glöder), ACES Filmic i samma shader-pass och 16× anisotropisk PBR-asfalt med anti-tiling (`0,68–0,92`).
* *Medel (`medium`):* skuggkarta 2048, `n8ao` i halv upplösning (2 denoise-sampel), selektiv HDR-bloom + ACES Filmic och 8× anisotropisk filtrering.
* *Låg (`low`):* direkt `WebGLRenderer`-utritning med ACES Filmic (aldrig dubbel tone mapping), skuggkarta 1024 och 4× anisotropi.

Himlen är fysisk nordisk dagshimmel (`turbidity: 2,5`, `rayleigh: 1,2`, solhöjd `36°`) inbakad i `scene.environment` via `PMREMGenerator`, med **väderkopplad atmosfär** (`LightingRig.setWeather('clear' | 'rain' | 'snow' | 'ice')` anpassar himlens grumlighet, solljus, PMREM och dimma efter regn, snöfall eller klar vinteris), så klarlack, borstad aluminium, blankis, vattenbassäng (`transmission: 0`) och Fresnel-hyttglas (`transmission: 0`) speglar exakt samma sol och horisont. Vid programvarurendering används högst medelnivå.

**Kamera & kamerainställningar (`src/ui/three/cameraConfig.ts`, v1.5.0):**
* **Vid lastkajen:** Översikt (`1`), Från kajen (`2`), Sida (`3`) och Ovanifrån (`4`) anpassar automatiskt avståndet efter både fordonslängd (från 7,35 m skåpbil till 13,6 m BK4-släp) och fönsterformat. `Q`/`E` roterar 15°, `+/−` zoomar och `0`/`Home` (samt `⌖ 0`) centrerar kameran. Med musen roterar, panorerar (begränsat inom gårdsplanen) och zoomar du med konfigurerbar dämpning och känslighet; pågående förflyttning avbryts direkt när du börjar dra. Vid ekipagelastning står motpartsfordonet vid Kajport B bakom det aktiva fordonet (`z = −4,8 m`) med diskret skylt så det aldrig skymmer sikten.
* **I Provkörning (`P`) & Truckläge (`Y`):** `C` växlar kamera (*Följekamera*, *Hyttvy*, *Sidoruta back*, *Hjulvy*, *Ovanifrån* respektive *Följe*, *Förare*, *Översikt*). Dra med mus/finger direkt i 3D-vyn för fri kamerarotation (inklusive huvudvridning i *Hyttvy* och *Sidoruta back*) och zooma med mushjulet; dubbelklick eller `0`/`Home` centrerar kameran (fri musrotation pausas automatiskt när *Musratt `N`* är aktiv). *Följekameran* vinklar sig mjukt ut utanför kajväggen vid start vid Kajport A, *Hyttvyn* ramar in både 3D-mätartavlan och den sekundära 3D-telemetriskärmen ovanför rattkransen, och `computePipLayout()` ser till att *Vänster/Höger backspegel*, *Back-/VBG-kamera* och *Motor-HUD (`6`)* aldrig överlappar varandra.
* **Kamerainställningar (`⚙ Kamera` / *Hjälp och information*):** synfält FOV (35–65°), mjuk OrbitControls-dämpning, rotations-, zoom- och panoreringskänslighet, inverterad vertikal styrning, fri kör-/truckkamera, mjuk återcentrering under färd, följekamerans avståndsskala (70–160 %) samt Ovanifrån-orientering (Nord upp / Fordonets riktning upp). Sparas lokalt i `stls.camera.v1`.

**Ljud:** syntetiserade effekter för pallyft, nedsättning, luftfjädring, vågens pip, motor, punktering och utfall. Ljudet kan
stängas av.

**Windows-app:** se [WINDOWS.md](WINDOWS.md).

## Uppdrag

Alla uppdrag använder den inbyggda profilen för CMO123, inte användarens redigerade profil, så att alla spelar på
samma villkor. Varje uppdrag är kontrollerat lösbart i `tests/missions.test.ts`: en giltig lösning finns bland
optimerarens kandidater.

| # | Uppdrag | Svårighet | Gods | Mål |
| --- | --- | --- | --- | --- |
| 1 | Första lasset | Lätt | 8 × 600 kg | Allt lastat, ingen överlast |
| 2 | Stödaxeln uppe | Lätt | 6 × 500 kg, A3 låst upplyft | Allt lastat, ingen överlast |
| 3 | Tungt och lätt | Medel | 6 × 1 100 + 8 × 300 kg | Allt lastat, minst 8 % marginal till varje gräns |
| 4 | Två stopp | Medel | 6 + 6 × 800 kg, stopp 1/2, båda med kaj | Stopp 1 kan lossas bakifrån utan att annat flyttas, laglig efter varje stopp |
| 5 | Kund utan kaj | Medel | 6 + 6 × 700 kg, blandat på kajen | Stopp 1 lossas med truck från vänster sida, stopp 2 bakifrån |
| 6 | Säkrad last | Medel | 6 × 600 kg; förutsättningar: EN 12642 kod L, STF 500 daN, μ 0,2 | Allt lastat, ingen överlast, lasten säkrad enligt TSFS 2017:25 med högst 6 spännband |
| 7 | Vinterbacken | Svår | 6 × 700 kg, packad snö (spelpremiss) | Allt lastat, ingen överlast, kan starta i 14 % uppförsbacke |
| 8 | Fullt flak | Svår | 6 × 1 200 + 12 × 400 kg (18 pallar), blandat på kajen | Allt lastat, ingen överlast (bara ordningen avgör) |
| 9 | Bärighetsklass 2 | Svår | 6 × 900 + 8 × 450 kg, BK2 | Minst 8 000 kg lastat, ingen överlast |
| 10 | Höga maskinpallar | Svår | 6 × 600 kg (höjd 1,9 m, tyngdpunkt 0,95 m); förutsättningar: friktionsmatta μ 0,6, EN 12642 kod L, STF 500 daN | Allt lastat, ingen överlast, säkrat utan spännband (förstängning mot framstam och sidoväggar mot tipprisk i sidled) |
| 11 | Framaxelfällan | Svår | 6 × 1 300 kg (stopp 2) + 6 × 800 kg (stopp 1), båda med kaj | Allt lastat, rätt lossningsordning bakifrån, ingen överlast varken vid avgång eller efter att stopp 1 lossats (undvik överlast > 9 000 kg på A1 när bakre motvikten försvinner) |
| 12 | Snedlast & kurvstabilitet | Medel | 6 × 1 100 kg (1,6 m) + 6 × 350 kg, blandat på kajen | Allt lastat, ingen överlast, symmetrisk lastning i bredd (`|y_G| ≤ 30 mm`) för jämn kurvstabilitet |
| 13 | Halvfulla vätsketankar | Svår | 4 × IBC-tank (60 % vätska, 660 kg, 1,2×1,0 m) + 6 × 900 kg maskinpall, blandat på kajen | Allt lastat, ingen överlast, symmetrisk lastning i bredd (`|y_G| ≤ 30 mm`) för att tämja vätskeskvalp i kurva |
| 14 | Skåp med kärra – stödlastfällan | Svår | 6 × 1 100 kg + 6 × 700 kg, blandat på kajen; förutsättning: 1 000 kg stödlast 8,6 m bakom A1 från 12 t typsläp | Allt lastat, ingen överlast, minst 4 % marginal trots stödlastens hävstång (+1 574 kg på boggin); provkörning startar med 12 t kärra |
| 15 | Stormbron & höga skåp | Svår | 6 × 500 kg elskåp (2,0 m, TP 1,0 m) + 6 × 1 250 kg baspall, blandat på kajen; förutsättning: våt asfalt, storm 21 m/s, gummimatta μ 0,6, EN 12642 kod XL, 0 spännband | Allt lastat, ingen överlast, säkrat utan spännband (förstängning ≤ 15 cm så 2 m-skåpen inte tippar, lätta skåp först så A1 ≤ 9 000 kg) och centrerat `|y_G| ≤ 25 mm` |
| 16 | Isfläcken vid utfarten | Svår | 6 × 1 050 kg vägsalt + 6 × 350 kg sandpall, blandat på kajen; förutsättning: packad snö & Split-μ-isfläck, stödaxel låst nere | Allt lastat, ingen överlast, kan starta i 8,5 % uppförsbacke på packad snö och centrerat `|y_G| ≤ 25 mm` (provkörning startar på Isbroms Split-μ) |
| 17 | Skyfall på motorvägen | Svår | 6 × 1 050 kg komponent + 3 × 400 kg kretspall, blandat på kajen; förutsättning: våt asfalt, 6 mm vattenbassäng, plastpall på räfflat aluminium (μ 0,15), EN 12642 kod L, diagonalsurrning LC 2 000 daN | Allt lastat, ingen överlast, minst 8 % axelmarginal, centrerat `|y_G| ≤ 25 mm` mot vattenplaning och säkrat med högst 12 band (3 täta diagonalkryss; provkörning startar på Vattenplaning 6 mm) |
| 18 | 24 m-ekipaget med fullsläp | Svår | 6 × 1 150 kg pappersrulle + 6 × 600 kg förpackning, blandat på kajen; förutsättning: 32 t 4-axligt fullsläp (0 kg stödlast, ~56 t tågvikt) | Allt lastat, ingen överlast, minst 8 % axelmarginal och knivskarp sidbalans `|y_G| ≤ 20 mm`; provkörning startar med 32 t fullsläp i **24 m Rondell & Svepprov** |
| 19 | BK4 64 t fjärrtåg | Svår | 6 × 1 100 kg stålrulle + 9 × 600 kg emballage (12 000 kg), blandat på kajen; BK4 + 38 t 5-axligt 25,25 m fullsläp (0 kg stödlast, ~63,6 t tågvikt) | Allt lastat inom BK4, minst 5 % axelmarginal (kräver centrerade tunga rullar i mitten) och sidbalans `|y_G| ≤ 20 mm`; provkörning startar med 38 t BK4-fullsläp i **Backprov +8 %** |
| 20 | Punktering på E4 | Svår | 6 × 1 050 kg maskinblock + 6 × 450 kg reservdel, blandat på kajen; förutsättning: sågat trä på aluminium (μ 0,4), EN 12642 kod L, STF 500 daN, ≤ 4 band | Allt lastat, ingen överlast, minst 12 % axelmarginal (avlasta framaxeln A1 för mindre sidodrag vid punktering), knivskarp sidbalans `|y_G| ≤ 15 mm` och ≤ 4 spännband; provkörning startar i **Punkteringsprov 70 km/h** |
| 21 | Hallandsåsen med 41 t ekipage | Svår | 6 × 1 000 kg maskinmodul + 6 × 600 kg kabeltrumma, blandat på kajen; förutsättning: 18 t centralaxelkärra (1 000 kg stödlast 8,6 m bakom A1, ~41 t tågvikt), sågat trä på aluminium (μ 0,4), EN 12642 kod L, STF 500 daN, ≤ 4 band | Allt lastat, ingen överlast, minst 4 % axelmarginal trots stödlastens hävstång, sidbalans `|y_G| ≤ 20 mm` och ≤ 4 spännband; provkörning startar med 18 t kärra i **Hallandsåsen −8 % (200 m)** (använd VEB+ och släpsträckbroms `H`) |
| 22 | Stålcoilen från SSAB | Svår | 2 × 2 400 kg liggande stålcoils (`COIL`, Ø 1,2 m) + 6 × 700 kg stödpall; förutsättning: gummimatta μ 0,6, EN 12642 kod XL, 0 spännband | Allt lastat, minst 5 % marginal, sidbalans `≤ 20 mm`, säkrat utan band – kräver klossning (`≥ 140 mm`) eller `39°` stålvagga enligt TSFS 2017:25 8 § |
| 23 | Fjärrtåget Göteborg–Luleå | Svår | 12 × 900 kg på dragbil (Kajport A) + 20 × 1 100 kg på 38 t 5-axligt BK4-fullsläp (Kajport B, antaget typsläp) | Lasta både dragbil och släp inom BK4 med minst 5 % marginal (akta dollyns 18 t-gräns!) och sidbalans `≤ 25 mm`; provkörning startar i **Släpbackning Kajport B** |
| 24 | Kundlossning med motviktstruck | Medel | 4 × 1 150 kg stående pappersrullar (`ROLL_ST`, stopp 1 från vänster sida) + 6 × 800 kg terminalpall (stopp 2 bakifrån), blandat på kajen | Allt lastat, stopp 1 kan tas ut från vänster sida utan att flytta stopp 2, lagligt vid avgång och efter stopp 1 (perfekt för körbara `Truckläge [Y]`) |

I *Säkrad last* är karossklass, bandens STF och friktionen **uppdragets förutsättningar**, inte uppgifter om CMO123.
Säkringsinställningarna är låsta, och banden räknas som monterade enligt planen. Uppdraget är lösbart med två rader om
tre pallar mot framstammen (3 + 3 band bakåt) eller tre rader tvärställda pallar (2 + 2 + 2). Se `tests/missions.test.ts`.

I *Vinterbacken* klarar bilen högst ungefär 13 % med stödaxeln nere. Med stödaxeln uppe och lasten längst fram
klarar den 15,9 % utan överlast. Står lasten längre bak blir drivaxeln överlastad. Se `tests/missions.test.ts`.

**Instruktören** i uppdragsrutan visar nästa steg utifrån det första målet som inte är uppfyllt
(`coachTip()` i `src/game/missions.ts`). Den pekar ut vart du ska titta, men ger inte lösningen.

**Alla uppdrag avslutas med kontrollvägning.** Tabellen visar risken för överlast vid vägning för optimerarens
bästa respektive mediankandidat bland de giltiga lösningarna (200 stickprov):

| Uppdrag | Bästa lösningen | Median |
| --- | --- | --- |
| Första lasset, Tungt och lätt, Kund utan kaj | 0 % | 0 % |
| Stödaxeln uppe, Två stopp | 0 % | 0,5 % |
| Fullt flak | 0 % | 1,5 % |
| Bärighetsklass 2 | 0 % | 17,5 % |

"Fullt flak" fick nya vikter (1 200/400 i stället för 1 100/500) när vägningen infördes. Med de gamla vikterna gav
även den bästa lösningen 21 % risk.

"Ingen överlast" betyder alla tre punkterna nedan:

* Den juridiska statusen är OK eller nära gräns.
* Ingen känd teknisk gräns är överskriden.
* Inga kollisioner.

**Kan inte fastställas ger aldrig godkänt.**

## Poäng

Uppdraget lämnas in med **Kör iväg** (Enter). Är något mål inte uppfyllt sägs vilket. Är allt uppfyllt kör
lastbilen iväg och resultatet visas.

| Del | Poäng |
| --- | --- |
| Klarat | 500 |
| Marginal till närmaste gräns | 30 per procentenhet, högst 300 |
| Tid | 200 inom referenstiden, sedan linjärt ned till 0 vid tre gånger referenstiden |
| Drag över referens | −10 per drag, högst −150 |
| Hjälp (★ Bästa plats, åtgärdsförslag) | −100 per gång |

* Stjärnor: 1 för klarat, 2 från 750 p och 3 från 900 p.
* Klockan står still när en meny är öppen.
* Bästa resultat sparas per uppdrag.
* Formeln finns i `src/game/missions.ts` och är testad mot handräknade värden.

## Plan framåt

### Infört i v2.0.0–v2.0.1 – "Från kaj till kund", HCT & 28 uppdrag

* **Ruttläget "Från kaj till kund" (`Kör rutt`):** sammanhängande 3,4 km 3D-landsväg (`src/ui/three/roadMesh.ts`, `src/game/route.ts`) med dynamisk ruttstart (`startS ≥ trainLen + 8 m`), terminalutfart (50), trafikplats (40, R ≈ 154 m), 80-landsväg med exakta **+7,0 %** klättring och **−8,0 %** utförsbacke (12,48 m platå, samplat per HCT-enhet), **Älvbron (BK2 · lokal max 24 m — faktisk BK2 prövad separat från lokal längdföreskrift)** med parallell **BK4/HCT-omfart**, **Stopp 1 kundgård utan lastkaj** med live delavlastning (`U`, `evaluateStop1Live`), **Polisens flygande kontrollplats** (live hel-tågsvägning via `evaluateRouteInspection` inkl. dolly och full 2–5 §§ avgift) samt **Stopp 2 logistiknav** med **Transportrapport** (`RouteHud.tsx`: verklig BSFC-diesel/LNG-förbrukning, CO₂ och verklig lastad nyttolast).
* **Deterministisk IDM AI-trafik (`src/physics/traffic.ts`, `src/ui/three/trafficMesh.ts`):** personbilar, skåpbilar och mötande lastbilar i 4 `InstancedMesh`-draw calls (med full `.dispose()` vid avmontering) med ställbar täthet (`Ingen / Normal / Tät`) och säker återcirkulation utanför spelarens tåg (±45 m) och övriga AI-fordon (≥ 35 m).
* **Typdragbil `TYP6X4` (6×4 tandem) & 1–3-leds HCT-ekipage (`models.ts`, `Scene3D.tsx`):** skjutbar 3D-vändskiva, gångbord, suzie-spiralslangar och 1–3 ledade 3D-enheter (`semi136`, `nordic27`, `bdouble32`, `adouble34`) drivna av 2×2 ABA-fysik med verklig CG-höjd, vältkonsekvens, höjdföljande skuggfrustum (`y` + 10 m bakåtförskjutning) och noll per-frame `Vector3`-allokeringar i kamerorna.
* **Uppdrag #25–28 (totalt 28 uppdrag):** *Distributionsrundan: Kaj till kund*, *BK2-bron i regnet*, *Nordisk kombination 26,4 m (64 t)* och *E4 Fjärrexpressen 34,5 m / 74 t*.

### Infört i v2.1.0 – "Realismlyft: Grafik, Terräng & Tunglastbilsfysik"

* **Landsväg 2.0 (`src/rendering/materials/AsphaltMaterial.ts`, `src/ui/three/roadMesh.ts`, `Scene3D.tsx`):** delad PBR-asfalt med ny världskoordinat-vätashader (`wetnessUniform` / `stls-pbr-asphalt-v2`, speglande pölar i regn med `roughness 0,14–0,28`) och 300 m-normaliserade UV:er + sanna 3D-lutningsnormaler (`computeRoadSurfaceNormal`) på hela 3,4 km-landsvägen och BK4-omfarten; 3D-profilerade grusvägrenar, diken (`−0,85 m`) och skogsslänter (öppna över älven `1 466–1 634 m`); **Älvbron 2.0** med bropelare ned till `y = −5,5 m` och fundament, längsgående stål-lådbalkar, kryssfackverk, 2 stål-dilatationsfogar (`s = 1 470 / 1 630 m`, kopplade till 2-DOF-fjädringen) och PBR-vattenyta; svenska vägkantsreflexstolpar (`InstancedMesh`), flerskiktad nordisk gran- och björkskog med färgvariation samt landmärkesbelysning (`RouteWorld.setNightMode`).
* **Sann 3D-backlutning, HCT-detaljer, AI-hjul & 3D-hyttfjädring (`models.ts`, `trafficMesh.ts`, `Scene3D.tsx`):**
  * Utvändig 4-punkts 3D-hyttfjädring (`cabMount` på `TruckModel`, rör sig synligt utifrån med `cabRoll`/`cabPitch` medan framskärmar sitter kvar i ramen).
  * `HctUnitsModel.sync()` och `trailerModel` samplar både främre koppling och bakaxelgrupp för exakt 3D-lutning i `+7 % / −8 %`-backar (samt fixat `-pose.roll`-krängningstecken på HCT), och visar luftbälgar, stänkskärmar, orange HDR-sidomarkeringslyktor, DUOMATIC-slangar, däckbuktning, styrbar sista axel (`≤ 30 km/h`), per-enhet glödande bromsskivor (`> 330 °C`), blågrå bromsrök (`> 340 °C`) och full `dispose()`.
  * AI-trafik följer backlutningen (`AiVehicle.pitchRad`) med 4 instansierade hjul per fordon och separat hytt/skåp för lastbilar; däckspår (`skidMarks`) följer höjd och lutning på landsvägen; helljus når `165 m` (`70 m` halvljus).

### Infört i v2.2.0 – "Sverigerutter, Väghändelser & Åkeriekonomi"

* **Tre data-drivna svenska 3D-rutter (`src/game/route.ts`, `src/ui/three/roadMesh.ts`, `Scene3D.tsx`):**
  * **Från kaj till kund** (`kaj_till_kund`, 3,4 km, `+7,0 / −8,0 %`, `summer_rural`, Älvbron BK2 + BK4-omfart), **Vinterfjället** (`vinterfjall`, 3,8 km, `+9,0 / −9,0 %`, `alpine_winter`, förvalt snöväglag, `16 m/s` fjällpass-sidvind och `μ = 0,15` svartis i dalgången) samt **E4 Fjärrexpressen** (`e4_hct`, 4,5 km, `+5,5 / −5,5 %`, `highway_coast`, `10,4 m` BK4/HCT-korridor med 420 m snedkabelbro **Högbron** i `18 m/s` sidvind utan BK2-gräns och Hamnterminalen).
  * `buildRouteWorld` bygger automatiskt ruttens 3D-terräng, vinterlandskap, 26 m höga bropyloner/kablar, ATK-fartkameror, TMA-skyddsfordon med blinkande pilskärmar, animerade 3D-älgar och växlande blåljus vid Polisens kontrollplats — allt med korrekt uppåtriktad winding (`cross.y > 0`) och full `.dispose()`.
* **Väghändelser & live 2D-minikarta (`src/game/routeEvents.ts`, `src/ui/sound.ts`, `src/ui/components/RouteHud.tsx`):**
  * ATK-fartkameror (`+3 km/h` mätmarginal, `2 000–4 000 kr` ordningsbot, HDR-blixt och slutarljud), TMA-vägarbeten (lokalt sänkt hastighetsgräns + filfrigångskontroll), korsande älgar (`≤ 125 m`, varningsljud, säkra passager & viltkollision) samt ruttlokala sidvinds- och svartiszonsfält direkt in i `stepDrive` och `stepMultiArticulation`.
  * Hopfällbar `44 px` live SVG-minikarta och höjdprofil (`Karta ▾ / ▸`) integrerad i `.route-hud`.
* **Åkeriekonomi, Körjournal, Ruttbästa, 6 Certifikat & Uppdrag #29–30 (`src/game/career.ts`, `src/ui/components/CareerModal.tsx`, `src/game/missions.ts`):**
  * `Rutter & Åkeri`-dialogen har tre flikar (*Svenska rutter (3)* med SVG-höjdprofiler och väghändelse-växlare, *Åkeri & Certifikat*, *Körjournal*). Beständig lagring i `stls.career.v1` (startkassa `150 000 kr`, 40 körningar, ruttbästa och 6 förarcertifikat). **Transportrapport 2.0** visar resultaträkning i SEK där lagstadgad överlastavgift enligt lag (1972:435) hålls skild från spelets kommersiella frakttariffer.
  * Två nya uppdrag (totalt **30 uppdrag**): **#29 Vinterfjället: Snöbacke ±9 %** (`CMO123`, `vinterfjall`) och **#30 E4 Högbron: 34,5 m / 74 t i sidvind** (`TYP6X4 + adouble34`, `e4_hct`).

### Infört i v2.3.0 – "Åkeri 2.0: Frakttavla, Flotta, Färdskrivare & Norrlands Skogsled"

* **Frakttavla & Åkerikontrakt (`src/game/contracts.ts`, `CareerModal.tsx`, `RouteHud.tsx`, `App.tsx`):** 6 varierade svenska kontrakt med kund, lastspecifikation, ETA-mål, max G-gräns för bräckligt gods, miljöbonus och åkerirykte (0–100 %). *"Acceptera & lasta"* placerar kontraktets gods direkt vid kajen med kontraktsremsa och live ETA/G-vakt i `.route-hud`.
* **Flotta, Verkstad & Drivmedelsval (`src/game/fleet.ts`, `career.ts`):** per-fordon däckmönsterdjup (`10,0 → 1,2 mm`, kopplat direkt till NASA TN D-2056 vattenplaning i ruttläget) och bromsbelägg (`100 → 0 %`, sparas med VEB+), drivmedelsval (`Diesel EN 590 / HVO100 / LNG / Bio-LNG`), verkstadstjänster, 5 utrustnings-/ekipagepaket för Frakttavlan samt **8 förarcertifikat** (nya: *Norrlandsproffs* & *Grön Transportör*).
* **Digital Färdskrivare & Eco-Coach (`src/game/telemetry.ts`, `RouteHud.tsx`):** `RouteTelemetryRecorder` + 0–100 Eco-betyg över 4 delmått, 3 datadrivna svenska km-tips och interaktiv 3-kanals SVG-färdskrivare (*Fart vs gräns*, *Bromstemp & VEB+*, *G-kraft & Backe*) i Transportrapport 3.0.
* **Rutt #4 (*Norrlands Timmer- & Gruvled*, 4,2 km), Väderfronter, LGF-traktor, Tjälskott, Stopp 1 & Uppdrag #31–32 (`route.ts`, `routeEvents.ts`, `roadMesh.ts`, `missions.ts`):** 1,4 km packad grusväg (`μ = 0,55`, ISO C), `±8,5 %`, timmerupplag, dynamiska väderfronter (snödrev, kustregnskur, älvdalsdimma), 3D LGF-traktor (`30 km/h`) med roterande varningsljus, tjälskott i 2-DOF-fjädringen, animerad 3D-kundtruck + live axeltrycks-diff vid Stopp 1, Polisens vågsedel-banner samt uppdrag **#31–32** (totalt **32 uppdrag**).

| Steg | Innehåll |
| --- | --- |
| Mer surrning | Direktsurrning, surrning med grimma (formeln finns) och spärrbalkar. Överfallssurrning finns sedan v0.13. |
| Kör pallyften själv | Styr pallyften eller trucken med tangentbordet. Kollisionskontrollen och åtkomstregeln är desamma. |
| Lossning vid stopp | Animerad lossning bakifrån och från sidan, med lossningsförloppets axeltryck efter varje stopp. |
| Introduktion | En guidad första nivå om axeltryck, boggi, stödaxel, BK-klass och vägning. |
| Karriär | Fler fordon med verifierad profil, och egna fordon via kalibrering mot riktiga vägningar. |

**Principer:**

* Spelregler får aldrig göra fysiken mildare.
* Uppskattade värden visas som uppskattade även i spelet.
* All spellogik ligger i rena TypeScript-moduler med tester, inte i 3D-koden.
