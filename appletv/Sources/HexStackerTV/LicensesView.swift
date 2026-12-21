import SwiftUI
import UIKit

/// Full-screen Licenses list for the tvOS display, pushed from the About page.
/// One focusable row per third-party component the app actually bundles: d-pad
/// Up/Down moves row focus and the focus engine scrolls the list, Select pushes
/// that license's text as its own page (LicenseTextView), and Menu pops back
/// (the NavigationStack's own handling).
///
/// A page rather than the old fold-open-in-place: folding a body open grew the
/// list by thousands of points and stepped focus through every paragraph, which
/// read poorly on the remote. A pushed page is the platform's own idiom, the
/// list never resizes, and the text scrolls itself.
///
/// The list is short by design: unlike Android (which bundles the whole AndroidX /
/// Compose Apache stack), the tvOS app runs on Apple system frameworks, which need
/// no attribution. What DOES ship third-party is the music, the font, the WebRTC
/// binary and what is compiled into the shared core.
///
/// The title localizes via `licenses_title`; the per-component license bodies and
/// names (BSD-3, OFL, the font/library names) stay English, as canonical license
/// texts are. No on-screen back hint (tvOS HIG: the remote navigates back).
struct LicensesListView: View {
    @FocusState private var focusedRow: Int?

    var body: some View {
        LicensePageScaffold(title: tr("licenses_title")) { contentW, _ in
            ScrollView(showsIndicators: false) {
                LazyVStack(spacing: contentW * 0.016) {
                    ForEach(Array(Self.entries.enumerated()), id: \.offset) { index, entry in
                        NavigationLink(value: AboutRoute.license(index)) {
                            LicenseRowLabel(entry: entry, width: contentW)
                        }
                        .buttonStyle(LicenseRowStyle())
                        .focused($focusedRow, equals: index)
                    }
                }
                // Room for the 4pt focus ring: the scroll view clips at
                // its bounds (web #results-list keeps 4px padding for
                // the same reason).
                .padding(4)
            }
        }
        // Seat focus on the first row so the remote is live on entry (matches the
        // Android screen; the stack restores it here after a text-page pop).
        .onAppear { focusedRow = 0 }
    }

    // MARK: - Attribution data (English-only license text, embedded verbatim)

    // fileprivate so the sibling LicenseTextView / LicenseRowLabel can name the type.
    fileprivate struct Entry {
        let name: String
        let author: String
        let license: String
        let body: String
    }

    // Music and font lead the list (the app's most audible/visible credits).
    fileprivate static let entries: [Entry] = [
        Entry(
            name: "Lunar Joyride",
            author: "FoxSynergy",
            license: "CC BY 3.0",
            body: """
            "Lunar Joyride" by FoxSynergy
            https://opengameart.org/content/lunar-joyride-8-bit
            Licensed under Creative Commons Attribution 3.0 Unported (CC BY 3.0)
            https://creativecommons.org/licenses/by/3.0/
            """),
        Entry(
            name: "Outfit",
            author: "The Outfit Project Authors",
            license: "SIL Open Font License 1.1",
            body: outfitOFL),
        Entry(
            name: "Filament",
            author: "The Android Open Source Project",
            license: "Apache License 2.0",
            body: filamentApache + notices("filament-notices")),
        Entry(
            name: "WebRTC",
            author: "The WebRTC project authors, Google Inc.",
            license: "BSD-3-Clause",
            body: bsd3Clause + notices("webrtc-notices")),
        Entry(
            name: "double-conversion",
            author: "The V8 project authors",
            license: "BSD-3-Clause",
            body: doubleConversionBSD),
        Entry(
            name: "Zstandard",
            author: "Meta Platforms, Inc. and affiliates",
            license: "BSD-3-Clause",
            body: zstdBSD),
    ]

    /// What a prebuilt library bundles itself (native/notices/, shared with Android).
    private static func notices(_ name: String) -> String {
        guard let url = Bundle.main.url(forResource: name, withExtension: "txt", subdirectory: "notices"),
              let text = try? String(contentsOf: url, encoding: .utf8) else {
            assertionFailure("no \(name)")
            return ""
        }
        return "\n\n" + text
    }

    private static let bsd3Clause = """
    Copyright (c) 2011, The WebRTC project authors. All rights reserved.
    Copyright (c) 2011, Google Inc. All rights reserved.

    Redistribution and use in source and binary forms, with or without
    modification, are permitted provided that the following conditions are
    met:

      * Redistributions of source code must retain the above copyright
        notice, this list of conditions and the following disclaimer.

      * Redistributions in binary form must reproduce the above copyright
        notice, this list of conditions and the following disclaimer in
        the documentation and/or other materials provided with the
        distribution.

      * Neither the name of Google nor the names of its contributors may
        be used to endorse or promote products derived from this software
        without specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
    "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
    LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
    A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
    HOLDERS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
    SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
    LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
    DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
    THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
    OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
    """

    // public/shared/fonts/OFL-Outfit.txt, verbatim.
    private static let outfitOFL = """
    Copyright 2021 The Outfit Project Authors (https://github.com/Outfitio/Outfit-Fonts)

    This Font Software is licensed under the SIL Open Font License, Version 1.1.
    This license is copied below, and is also available with a FAQ at:
    http://scripts.sil.org/OFL


    -----------------------------------------------------------
    SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
    -----------------------------------------------------------

    PREAMBLE
    The goals of the Open Font License (OFL) are to stimulate worldwide
    development of collaborative font projects, to support the font creation
    efforts of academic and linguistic communities, and to provide a free and
    open framework in which fonts may be shared and improved in partnership
    with others.

    The OFL allows the licensed fonts to be used, studied, modified and
    redistributed freely as long as they are not sold by themselves. The
    fonts, including any derivative works, can be bundled, embedded,
    redistributed and/or sold with any software provided that any reserved
    names are not used by derivative works. The fonts and derivatives,
    however, cannot be released under any other type of license. The
    requirement for fonts to remain under this license does not apply
    to any document created using the fonts or their derivatives.

    DEFINITIONS
    "Font Software" refers to the set of files released by the Copyright
    Holder(s) under this license and clearly marked as such. This may
    include source files, build scripts and documentation.

    "Reserved Font Name" refers to any names specified as such after the
    copyright statement(s).

    "Original Version" refers to the collection of Font Software components as
    distributed by the Copyright Holder(s).

    "Modified Version" refers to any derivative made by adding to, deleting,
    or substituting -- in part or in whole -- any of the components of the
    Original Version, by changing formats or by porting the Font Software to a
    new environment.

    "Author" refers to any designer, engineer, programmer, technical
    writer or other person who contributed to the Font Software.

    PERMISSION & CONDITIONS
    Permission is hereby granted, free of charge, to any person obtaining
    a copy of the Font Software, to use, study, copy, merge, embed, modify,
    redistribute, and sell modified and unmodified copies of the Font
    Software, subject to the following conditions:

    1) Neither the Font Software nor any of its individual components,
    in Original or Modified Versions, may be sold by itself.

    2) Original or Modified Versions of the Font Software may be bundled,
    redistributed and/or sold with any software, provided that each copy
    contains the above copyright notice and this license. These can be
    included either as stand-alone text files, human-readable headers or
    in the appropriate machine-readable metadata fields within text or
    binary files as long as those fields can be easily viewed by the user.

    3) No Modified Version of the Font Software may use the Reserved Font
    Name(s) unless explicit written permission is granted by the corresponding
    Copyright Holder. This restriction only applies to the primary font name as
    presented to the users.

    4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
    Software shall not be used to promote, endorse or advertise any
    Modified Version, except to acknowledge the contribution(s) of the
    Copyright Holder(s) and the Author(s) or with their explicit written
    permission.

    5) The Font Software, modified or unmodified, in part or in whole,
    must be distributed entirely under this license, and must not be
    distributed under any other license. The requirement for fonts to
    remain under this license does not apply to any document created
    using the Font Software.

    TERMINATION
    This license becomes null and void if any of the above conditions are
    not met.

    DISCLAIMER
    THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
    EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
    MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
    OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
    COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
    INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
    DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
    FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
    OTHER DEALINGS IN THE FONT SOFTWARE.
    """

    // LICENSE of the Filament checkout native/filament.pin names, verbatim.
    private static let filamentApache = """
                                     Apache License
                               Version 2.0, January 2004
                            http://www.apache.org/licenses/

       TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

       1. Definitions.

          "License" shall mean the terms and conditions for use, reproduction,
          and distribution as defined by Sections 1 through 9 of this document.

          "Licensor" shall mean the copyright owner or entity authorized by
          the copyright owner that is granting the License.

          "Legal Entity" shall mean the union of the acting entity and all
          other entities that control, are controlled by, or are under common
          control with that entity. For the purposes of this definition,
          "control" means (i) the power, direct or indirect, to cause the
          direction or management of such entity, whether by contract or
          otherwise, or (ii) ownership of fifty percent (50%) or more of the
          outstanding shares, or (iii) beneficial ownership of such entity.

          "You" (or "Your") shall mean an individual or Legal Entity
          exercising permissions granted by this License.

          "Source" form shall mean the preferred form for making modifications,
          including but not limited to software source code, documentation
          source, and configuration files.

          "Object" form shall mean any form resulting from mechanical
          transformation or translation of a Source form, including but
          not limited to compiled object code, generated documentation,
          and conversions to other media types.

          "Work" shall mean the work of authorship, whether in Source or
          Object form, made available under the License, as indicated by a
          copyright notice that is included in or attached to the work
          (an example is provided in the Appendix below).

          "Derivative Works" shall mean any work, whether in Source or Object
          form, that is based on (or derived from) the Work and for which the
          editorial revisions, annotations, elaborations, or other modifications
          represent, as a whole, an original work of authorship. For the purposes
          of this License, Derivative Works shall not include works that remain
          separable from, or merely link (or bind by name) to the interfaces of,
          the Work and Derivative Works thereof.

          "Contribution" shall mean any work of authorship, including
          the original version of the Work and any modifications or additions
          to that Work or Derivative Works thereof, that is intentionally
          submitted to Licensor for inclusion in the Work by the copyright owner
          or by an individual or Legal Entity authorized to submit on behalf of
          the copyright owner. For the purposes of this definition, "submitted"
          means any form of electronic, verbal, or written communication sent
          to the Licensor or its representatives, including but not limited to
          communication on electronic mailing lists, source code control systems,
          and issue tracking systems that are managed by, or on behalf of, the
          Licensor for the purpose of discussing and improving the Work, but
          excluding communication that is conspicuously marked or otherwise
          designated in writing by the copyright owner as "Not a Contribution."

          "Contributor" shall mean Licensor and any individual or Legal Entity
          on behalf of whom a Contribution has been received by Licensor and
          subsequently incorporated within the Work.

       2. Grant of Copyright License. Subject to the terms and conditions of
          this License, each Contributor hereby grants to You a perpetual,
          worldwide, non-exclusive, no-charge, royalty-free, irrevocable
          copyright license to reproduce, prepare Derivative Works of,
          publicly display, publicly perform, sublicense, and distribute the
          Work and such Derivative Works in Source or Object form.

       3. Grant of Patent License. Subject to the terms and conditions of
          this License, each Contributor hereby grants to You a perpetual,
          worldwide, non-exclusive, no-charge, royalty-free, irrevocable
          (except as stated in this section) patent license to make, have made,
          use, offer to sell, sell, import, and otherwise transfer the Work,
          where such license applies only to those patent claims licensable
          by such Contributor that are necessarily infringed by their
          Contribution(s) alone or by combination of their Contribution(s)
          with the Work to which such Contribution(s) was submitted. If You
          institute patent litigation against any entity (including a
          cross-claim or counterclaim in a lawsuit) alleging that the Work
          or a Contribution incorporated within the Work constitutes direct
          or contributory patent infringement, then any patent licenses
          granted to You under this License for that Work shall terminate
          as of the date such litigation is filed.

       4. Redistribution. You may reproduce and distribute copies of the
          Work or Derivative Works thereof in any medium, with or without
          modifications, and in Source or Object form, provided that You
          meet the following conditions:

          (a) You must give any other recipients of the Work or
              Derivative Works a copy of this License; and

          (b) You must cause any modified files to carry prominent notices
              stating that You changed the files; and

          (c) You must retain, in the Source form of any Derivative Works
              that You distribute, all copyright, patent, trademark, and
              attribution notices from the Source form of the Work,
              excluding those notices that do not pertain to any part of
              the Derivative Works; and

          (d) If the Work includes a "NOTICE" text file as part of its
              distribution, then any Derivative Works that You distribute must
              include a readable copy of the attribution notices contained
              within such NOTICE file, excluding those notices that do not
              pertain to any part of the Derivative Works, in at least one
              of the following places: within a NOTICE text file distributed
              as part of the Derivative Works; within the Source form or
              documentation, if provided along with the Derivative Works; or,
              within a display generated by the Derivative Works, if and
              wherever such third-party notices normally appear. The contents
              of the NOTICE file are for informational purposes only and
              do not modify the License. You may add Your own attribution
              notices within Derivative Works that You distribute, alongside
              or as an addendum to the NOTICE text from the Work, provided
              that such additional attribution notices cannot be construed
              as modifying the License.

          You may add Your own copyright statement to Your modifications and
          may provide additional or different license terms and conditions
          for use, reproduction, or distribution of Your modifications, or
          for any such Derivative Works as a whole, provided Your use,
          reproduction, and distribution of the Work otherwise complies with
          the conditions stated in this License.

       5. Submission of Contributions. Unless You explicitly state otherwise,
          any Contribution intentionally submitted for inclusion in the Work
          by You to the Licensor shall be under the terms and conditions of
          this License, without any additional terms or conditions.
          Notwithstanding the above, nothing herein shall supersede or modify
          the terms of any separate license agreement you may have executed
          with Licensor regarding such Contributions.

       6. Trademarks. This License does not grant permission to use the trade
          names, trademarks, service marks, or product names of the Licensor,
          except as required for reasonable and customary use in describing the
          origin of the Work and reproducing the content of the NOTICE file.

       7. Disclaimer of Warranty. Unless required by applicable law or
          agreed to in writing, Licensor provides the Work (and each
          Contributor provides its Contributions) on an "AS IS" BASIS,
          WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
          implied, including, without limitation, any warranties or conditions
          of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
          PARTICULAR PURPOSE. You are solely responsible for determining the
          appropriateness of using or redistributing the Work and assume any
          risks associated with Your exercise of permissions under this License.

       8. Limitation of Liability. In no event and under no legal theory,
          whether in tort (including negligence), contract, or otherwise,
          unless required by applicable law (such as deliberate and grossly
          negligent acts) or agreed to in writing, shall any Contributor be
          liable to You for damages, including any direct, indirect, special,
          incidental, or consequential damages of any character arising as a
          result of this License or out of the use or inability to use the
          Work (including but not limited to damages for loss of goodwill,
          work stoppage, computer failure or malfunction, or any and all
          other commercial damages or losses), even if such Contributor
          has been advised of the possibility of such damages.

       9. Accepting Warranty or Additional Liability. While redistributing
          the Work or Derivative Works thereof, You may choose to offer,
          and charge a fee for, acceptance of support, warranty, indemnity,
          or other liability obligations and/or rights consistent with this
          License. However, in accepting such obligations, You may act only
          on Your own behalf and on Your sole responsibility, not on behalf
          of any other Contributor, and only if You agree to indemnify,
          defend, and hold each Contributor harmless for any liability
          incurred by, or claims asserted against, such Contributor by reason
          of your accepting any such warranty or additional liability.

       END OF TERMS AND CONDITIONS

       APPENDIX: How to apply the Apache License to your work.

          To apply the Apache License to your work, attach the following
          boilerplate notice, with the fields enclosed by brackets "[]"
          replaced with your own identifying information. (Don't include
          the brackets!)  The text should be enclosed in the appropriate
          comment syntax for the file format. We also recommend that a
          file or class name and description of purpose be included on the
          same "printed page" as the copyright notice for easier
          identification within third-party archives.

       Copyright 2023 The Android Open Source Project

       Licensed under the Apache License, Version 2.0 (the "License");
       you may not use this file except in compliance with the License.
       You may obtain a copy of the License at

           http://www.apache.org/licenses/LICENSE-2.0

       Unless required by applicable law or agreed to in writing, software
       distributed under the License is distributed on an "AS IS" BASIS,
       WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
       See the License for the specific language governing permissions and
       limitations under the License.
    """

    // native/vendor/double-conversion/LICENSE, verbatim.
    private static let doubleConversionBSD = """
    Copyright 2006-2011, the V8 project authors. All rights reserved.
    Redistribution and use in source and binary forms, with or without
    modification, are permitted provided that the following conditions are
    met:

        * Redistributions of source code must retain the above copyright
          notice, this list of conditions and the following disclaimer.
        * Redistributions in binary form must reproduce the above
          copyright notice, this list of conditions and the following
          disclaimer in the documentation and/or other materials provided
          with the distribution.
        * Neither the name of Google Inc. nor the names of its
          contributors may be used to endorse or promote products derived
          from this software without specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
    "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
    LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
    A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
    OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
    SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
    LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
    DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
    THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
    OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
    """

    // native/vendor/zstd/LICENSE, verbatim.
    private static let zstdBSD = """
    BSD License

    For Zstandard software

    Copyright (c) Meta Platforms, Inc. and affiliates. All rights reserved.

    Redistribution and use in source and binary forms, with or without modification,
    are permitted provided that the following conditions are met:

     * Redistributions of source code must retain the above copyright notice, this
       list of conditions and the following disclaimer.

     * Redistributions in binary form must reproduce the above copyright notice,
       this list of conditions and the following disclaimer in the documentation
       and/or other materials provided with the distribution.

     * Neither the name Facebook, nor Meta, nor the names of its contributors may
       be used to endorse or promote products derived from this software without
       specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
    ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
    WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
    DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
    ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
    (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
    LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
    ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
    SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
    """
}

/// One license's text, full-screen and scrolling on its own (pushed by a list
/// row; the page title is the component name, existing data, no new copy).
struct LicenseTextView: View {
    let index: Int

    var body: some View {
        let entry = LicensesListView.entries[min(max(index, 0), LicensesListView.entries.count - 1)]
        LicensePageScaffold(title: entry.name) { _, viewportH in
            LicenseTextBody(text: entry.body, viewportH: viewportH)
        }
    }
}

/// The text sliced into blocks of HALF THE VIEWPORT, each an invisible focus
/// stop, and the FOCUS ENGINE does the scrolling: Down moves to the next
/// block, the engine scrolls it into view, and the text advances half a
/// screen. Focusable content is not a workaround here, it IS how tvOS
/// scrolls: a ScrollView moves to reveal the focused view, and there is no
/// other lever. SwiftUI has no first-class long-text view, and the UIKit one
/// does not survive the trip (a UITextView rendered but never took focus with
/// isSelectable set, canBecomeFocused overridden, and a controller vending
/// preferredFocusEnvironments); a plain `ScrollView { Text }.focusable()`
/// does not scroll either. Blocks and not paragraphs: paragraphs are uneven,
/// so the text lurched a line at a time through short ones. This mechanism
/// (and those measurements) come from the about-licenses-rjwyn spike.
private struct LicenseTextBody: View {
    let text: String
    let viewportH: CGFloat

    /// Monospace: display faces are unreadable at license-text length, and the
    /// canonical texts are hard-wrapped for a fixed pitch. 26pt for the
    /// 10-foot read; the ~72-column hard wrap still fits the full-width page
    /// (72 chars x ~0.6em advance = ~1120pt inside the ~1730pt content width).
    private static let size: CGFloat = 26
    private static let lineH = UIFont(name: "Menlo", size: size)?.lineHeight ?? size * 1.21

    /// Sliced into half-viewport blocks, measured in LINES: the text is
    /// hard-wrapped well inside the full-width page, so no line soft-wraps and
    /// a block's height is exactly its line count times the line height.
    private var blocks: [String] {
        let lines = text.components(separatedBy: "\n")
        let per = max(4, Int((viewportH * 0.5) / Self.lineH))
        return stride(from: 0, to: lines.count, by: per).map {
            lines[$0..<min($0 + per, lines.count)].joined(separator: "\n")
        }
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            // No spacing and no decoration: the blocks are slices of ONE text,
            // so any gap or highlight would show up as a seam mid-paragraph.
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { _, chunk in
                    Text(chunk)
                        .font(.custom("Menlo", size: Self.size))
                        .foregroundColor(UITheme.textSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .focusable()
                }
            }
        }
    }
}

/// The shared Licenses page chrome: no fill, so the lobby's falling pieces
/// keep rendering beneath (these pages live under `case .lobby`), leading
/// title inside the title-safe area, and the content sized by a GeometryReader
/// so the text page can slice against the real body height.
private struct LicensePageScaffold<Content: View>: View {
    let title: String
    @ViewBuilder let content: (CGFloat, CGFloat) -> Content   // (contentW, bodyH)

    var body: some View {
        GeometryReader { geo in
            let vp = Vp(fullScreenOf: geo)
            let W = vp.w, H = vp.h
            let margin = H * 0.05
            let contentW = W - (W * 0.05) * 2

            VStack(alignment: .leading, spacing: 0) {
                // No on-screen back hint (tvOS HIG): the remote's Back/Menu button
                // navigates back implicitly. The title carries the gap the hint used
                // to hold before the list.
                Text(title)
                    .styled(font: AppFont.extraBold, size: max(30, min(H * 0.05, 52)),
                            color: UITheme.textPrimary, tracking: -0.01)
                    .lineLimit(1)
                    .padding(.bottom, margin * 0.5)

                GeometryReader { body in
                    content(contentW, body.size.height)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(.horizontal, W * 0.05)
            .padding(.vertical, H * 0.05)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// A license list row face in the app's card language: name over author on
/// the left, the license tag in a recessed capsule chip on the right.
private struct LicenseRowLabel: View {
    let entry: LicensesListView.Entry
    let width: CGFloat

    var body: some View {
        let padX = width * 0.022
        let padY = width * 0.016
        // 10-foot scale in line with the result rows (~3vh names): the first
        // cut used web-ish point sizes and read too small from the couch.
        let nameSize = max(24, min(width * 0.019, 36))
        let subSize = max(18, min(width * 0.014, 26))
        let chipSize = max(16, min(width * 0.011, 22))

        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: padY * 0.35) {
                Text(entry.name)
                    .styled(font: AppFont.extraBold, size: nameSize,
                            color: UITheme.textPrimary, tracking: -0.01)
                    .lineLimit(1)
                Text(entry.author)
                    .styled(font: AppFont.medium, size: subSize, color: UITheme.textSecondary)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // Quiet chip: recessed dark capsule, keeps its intrinsic width
            // pinned right.
            Text(entry.license)
                .styled(font: AppFont.bold, size: chipSize, color: UITheme.textSecondary)
                .lineLimit(1)
                .padding(.horizontal, chipSize)
                .frame(height: chipSize * 2.3)
                .background(Capsule(style: .circular).fill(UITheme.socket(0.35)))
                .layoutPriority(1)
        }
        .padding(.horizontal, padX)
        .padding(.vertical, padY)
    }
}

/// Flat card (web .result-row: 20px radius, bg-card), the same surface as the
/// result rows; focus adds the white ring + 6% wash, minus the scale pop,
/// which reads wrong on a full-width row. Press drops the wash.
private struct LicenseRowStyle: ButtonStyle {
    @Environment(\.isFocused) private var focused

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 20, style: .circular)
        let pressed = configuration.isPressed
        return configuration.label
            .background(shape.fill(UITheme.bgCard))
            .overlay(shape.fill(Color.white.opacity(focused && !pressed ? 0.06 : 0)))
            .overlay(shape.stroke(focused ? Color.white : .clear, lineWidth: 4))
            .animation(PressFeel.press, value: pressed)
    }
}
