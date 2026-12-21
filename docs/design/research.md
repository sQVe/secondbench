# Research

This page summarizes the targeted literature review, product precedents, accessibility criteria and
validation plan behind the Secondbench design. It was a targeted review rather than a systematic
study. No technician or learner trials have run on Secondbench yet, so every workspace hypothesis
remains unproven until tested on real licensed boards under
[ADR 0001](../adr/0001-realism-means-behavior.md) and
[ADR 0004](../adr/0004-open-kicad-boards-first.md).

## Board work and circuit troubleshooting

| Source                                                                                                                                                                                                           | Key finding and boundary                                                                                                                                        | Design implication                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Chatterjee et al., Augmented Silkscreen (DIS 2021)](https://doi.org/10.1145/3461778.3462091) ([PDF](https://ubicomplab.cs.washington.edu/pdfs/augmented_silkscreen.pdf))                                        | Six participants localized named board and schematic targets faster when linked, and preferred off-board metadata to avoid hiding parts.                        | Separate locating a known reference from exposing circuit facts. Keep long details in the Inspector.    |
| [Chatterjee et al., ARDW (UIST 2022)](https://doi.org/10.1145/3526113.3545684) ([PDF](https://holographica.space/wp-content/uploads/2022/11/ARDW-An-Augmented-Reality-Workbench-for-Printed-Circuit.pdf#page=1)) | Ten participants found physical parts faster with projection, while reverse lookup showed no significant difference and broad ground highlights caused clutter. | Make `Show on board` explicit, default to one selected item and keep broad net highlights optional.     |
| [Dounas-Frazer et al. (2016)](https://arxiv.org/pdf/1603.03684)                                                                                                                                                  | Eight student pairs debugging a two-fault amplifier frequently made wrong changes, revised hypotheses and varied widely in post-fix checking.                   | Preserve sequential work history, allow post-removal checks and separate replacement from verification. |
| [Bianchi et al., INLINE (2024)](https://doi.org/10.1145/3660250)                                                                                                                                                 | Exploratory study of twelve makers refining and comparing embedded debugging observations.                                                                      | Observe which comparisons technicians actually request before making permanent panes.                   |

## Learning, transfer and help seeking

| Source                                                                                                                                                                                                                                                        | Key finding and boundary                                                                                                                                                 | Design implication                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| [Finkelstein et al. (2005)](https://journals.aps.org/prper/pdf/10.1103/PhysRevSTPER.1.010103)                                                                                                                                                                 | Introductory DC simulation sections outperformed equipment sections on conceptual and circuit-building tasks (section-level assignment).                                 | Evaluate transfer with unaided tasks rather than assuming simulated hand motions teach manual soldering.       |
| [Reisslein et al. (2006)](https://faculty.engineering.asu.edu/mre/wp-content/uploads/sites/31/2020/02/Exp_Rev_LI06.pdf)                                                                                                                                       | Across 185 students, prior knowledge interacted with example-first versus problem-first order on near tasks, not distant transfer.                                       | Support worked examples in lessons and unassisted entry in practice without guessing expertise from speed.     |
| [Hochholdinger and Schaper (2013)](https://www.journal-of-technical-education.de/index.php/joted/article/download/11/8)                                                                                                                                       | Matched mechatronics apprentices improved on similar simulated faults without a detected gain on novel faults or real hardware.                                          | Test transfer on unfamiliar boards instead of optimizing only for familiar case completion.                    |
| [Roll et al.](https://pact.cs.cmu.edu/koedinger/pubs/Roll%20JLI.pdf), [Chernikova et al.](https://repository.isls.org/bitstream/1/6557/1/2355-2356.pdf), [Hamstra et al.](https://bcsimulation.ca/wp-content/uploads/2019/08/FA-Fidelity-in-Sim-Training.pdf) | Help feedback changed help habits without raising subject learning in geometry, meta-analytic support effects varied widely, and fidelity should match the target skill. | Separate `Help` from `Hints`, do not score hint count as mastery and align fidelity with diagnostic decisions. |

## Workspace, menus, views and interruptions

- **Multiple views and overlays.**
  [Wang Baldonado et al.](https://www.cs.loyola.edu/~lawrie/CS774/S06/research/p110-wang_baldonado.pdf),
  [Tory et al.](https://pubmed.ncbi.nlm.nih.gov/16382603/),
  [Hornbæk et al.](https://www.cs.umd.edu/~bederson/images/pubs_pdfs/p362-hornbaek.pdf) and
  [Javed et al.](https://www.cs.au.dk/~elm/pdf/multilinevis.pdf) highlight view-switching costs,
  overview tradeoffs and provenance clarity. Default to one primary board view, add splits
  explicitly and separate before-and-after traces first.
- **Stable controls and windowing.**
  [Findlater and McGrenere (2004)](https://www.cs.ubc.ca/labs/edapt/papers/findlater2004.pdf),
  [Findlater (2008)](https://www.cs.ubc.ca/~joanna/papers/CHI2008_Findlater.pdf),
  [Findlater et al. (2009)](https://www.cs.ubc.ca/~joanna/papers/CHI2009_Findlater.pdf),
  [Scarr et al.](https://www.csse.canterbury.ac.nz/andrew.cockburn/papers/commandMap-finalCamera.pdf),
  [Bly and Rosenberg (1986)](https://meidosem.com/work/articles/multifenetrage/bly1986.pdf),
  [Zeidler et al.](https://www.cs.auckland.ac.nz/~lutteroth/publications/ZeidlerEtAl2013-StackAndTile.pdf),
  [Bragdon et al.](https://andrewbragdon.com/papers/p2503-bragdon.pdf) and
  [Grudin](https://www.microsoft.com/en-us/research/publication/primary-tasks-and-peripheral-awareness-a-field-study-of-multiple-monitor-use/)
  support predictable defaults, user-ordered controls and easy layout recovery while warning that
  menu studies do not settle fixed-rack versus inline-accordion docks on their own.
- **Modes, targeting and HUD proximity.**
  [Sellen et al.](https://www.billbuxton.com/ModeErrorsHCI.pdf),
  [Goettl et al.](https://doi.org/10.1080/00140139108964846),
  [Peacocke et al.](https://www.cas.mcmaster.ca/~carette/publications/HUDs.pdf),
  [Grossman and Balakrishnan](https://www.dgp.toronto.edu/public_user/ravin/papers/chi2005_bubblecursor.pdf)
  and [Mott and Wobbrock](https://faculty.washington.edu/wobbrock/pubs/chi-14.01.pdf) reinforce
  visible mode and action previews near the pointer while rejecting magnetic snapping where bare
  mask is a valid probe target.
- **Interruptions.**
  [Altmann and Trafton (2004)](https://interruptions.net/literature/Altmann-CogSci04.pdf),
  [Trafton et al. (2005)](https://gregtrafton.com/papers/trafton.hfes05_0.pdf),
  [Guo et al. (2021)](https://doi.org/10.1016/j.apergo.2021.103506) and
  [Parnin and Rugaber (2011)](https://chrisparnin.me/pdf/parnin-sqj11.pdf) show resumption costs and
  motivate clear last-confirmed-state recovery without implying a suggested next diagnostic step.

## Nielsen Norman Group synthesis

Guidance across NN/g's
[complexity framework](https://www.nngroup.com/articles/complex-application-design-framework/),
[complex application design](https://www.nngroup.com/articles/complex-application-design/),
[heuristics](https://www.nngroup.com/articles/usability-heuristics-complex-applications/),
[specialist users](https://www.nngroup.com/articles/complex-apps-users/),
[slips](https://www.nngroup.com/articles/slips/) versus
[mistakes](https://www.nngroup.com/articles/user-mistakes/),
[progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/),
[tabs](https://www.nngroup.com/articles/tabs-used-right/),
[spatial memory](https://www.nngroup.com/articles/spatial-memory/),
[modes](https://www.nngroup.com/articles/modes/),
[dashboards](https://www.nngroup.com/articles/dashboards-preattentive/),
[dialogs](https://www.nngroup.com/articles/modal-nonmodal-dialog/),
[accelerators](https://www.nngroup.com/articles/ui-accelerators/),
[help](https://www.nngroup.com/articles/help-and-documentation/) and
[expert usability testing](https://www.nngroup.com/articles/testing-expert-users/) informed four
choices. Separate monitoring from settings, prevent focus-induced slips, keep the board operable
alongside non-modal details, and test with
[counterbalanced designs](https://www.nngroup.com/articles/between-within-subjects/) and
[goal-based scenarios](https://www.nngroup.com/articles/task-scenarios-usability-testing/). These
articles overlap and are design inferences rather than tests of Secondbench.

## Product, hardware and accessibility references

- **Workspace precedents.**
  [KiCad 10 PCB Editor](https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html),
  [KiCad board format](https://dev-docs.kicad.org/en/file-formats/sexpr-pcb/),
  [FlexBV 6](https://pldaniels.com/flexbv6/manual/flexbv-manual.html),
  [Altium cross-probing](https://www.altium.com/documentation/altium-designer/activebom/creating-document),
  [Fusion Electronics](https://help.autodesk.com/cloudhelp/ENU/Fusion-ECAD/files/ECD-DESIGNS-DOCS-CPT.htm),
  [NI Multisim](https://www.ni.com/docs/en-US/bundle/multisim/page/topics/using-an-instrument.html),
  [Blender areas](https://docs.blender.org/manual/en/latest/interface/window_system/areas.html?highlight=new+window),
  [Photoshop workspace](https://helpx.adobe.com/photoshop/desktop/get-started/learn-the-basics/workspace-overview.html),
  [VS Code custom layout](https://code.visualstudio.com/docs/configure/custom-layout),
  [Factorio remote view](https://www.factorio.com/blog/post/fff-380) and
  [EVE Photon UI](https://www.eveonline.com/news/view/improving-photon-ui).
- **Instrument, repair and solver references.**
  [ngspice manual](https://ngspice.sourceforge.io/docs/ngspice-manual.pdf),
  [XSPICE](https://ngspice.sourceforge.io/xspice.html),
  [Fluke 117](https://www.fluke.com/en/product/electrical-testing/digital-multimeters/fluke-117),
  [Fluke 87V Ex](https://media.fluke.com/b62034b8-77ab-4322-9ad8-b10800c2b662_original%20file.pdf#page=17),
  [Keysight bench supply](https://www.keysight.com/gq/en/assets/9018-01077/user-manuals/9018-01077.pdf#page=10),
  [Plugable USB meter](https://plugable.com/products/usbc-vameter3),
  [USB-IF power tests](https://www.usb.org/sites/default/files/USB%20Type%20C%20Functional%20Test%20Specification%202023%2002%2023.pdf#page=25),
  [FLIR imaging guide](https://docs.flir.com/T810664/en-US/latest/d1010329e1132.html),
  [Tektronix trigger primer](https://www.tek.com/en/documents/primer/triggering-fundamentals-pinpoint-triggering-and-event-search-mark-dpo7000-0),
  [Tektronix grounding guide](https://download.tek.com/document/51W_10640_1.pdf#page=4),
  [Chemtronics freeze spray](https://www.chemtronics.com/case-study-using-freeze-spray-to-bring-a-10m-system-back-to-life),
  [Murata MLCC rework](https://www.murata.com/en-us/support/faqs/capacitor/ceramiccapacitor/char/0042),
  [Hakko chip tweezers](https://www.hakko.com/english/products/hakko_fx8804.html),
  [iFixit post-repair guide](https://www.ifixit.com/Wiki/Troubleshooting_Problems_After_a_Repair),
  [Littelfuse fuseology](https://www.littelfuse.com/assetdocs/littelfuse-xev-fuseology-application-guide?assetguid=268e3a78-4888-4df1-97f0-41ecebb70b03#page=8),
  [TI QFN note](https://www.ti.com/lit/an/slua271c/slua271c.pdf),
  [Analog Devices BGA note](https://www.analog.com/media/en/technical-documentation/product-information/assembly-considerations-for-umodule-bga-lga-package.pdf),
  [UEEEC0029](https://training.gov.au/TrainingComponentFiles/UEE/UEEEC0029_R1.pdf#page=3) and
  [Olimex ESP32-PoE](https://www.olimex.com/Products/IoT/ESP32/ESP32-POE/open-source-hardware).
- **Accessibility checks.** Audit real prototypes against [WCAG 2.2](https://www.w3.org/TR/wcag/)
  ([target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html),
  [dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements),
  [pointer cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation.html),
  [character shortcuts](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html),
  [unobscured focus](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html),
  [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow),
  [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)),
  [ARIA keyboard practices](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/) and
  [Xbox UI context guidance](https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/114).

## Validation plan before production UI

1. Observe practiced technicians and less experienced learners separately without naming UI
   controls.
2. Compare the fixed rack against inline expanded controls using counterbalanced equivalent cases,
   never repeating the same fault to the same participant.
3. Measure four areas separately, namely first-use discovery, counterbalanced execution, dense-board
   precision across split axes and transfer on an unfamiliar board.
4. Treat any silent contact, active-lead or output change, stale reading shown as live, or leaked
   withheld case data as a blocking defect regardless of task speed.
