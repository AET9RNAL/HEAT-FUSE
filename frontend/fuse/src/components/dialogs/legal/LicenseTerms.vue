<template>
    <div class="legal-doc">
        <p class="intro">
            These terms explain the FUSE software license and the fair play rules for FUSE
            plugins. In these terms, "we" means AETERNAL (github.com/AET9RNAL), the operator of FUSE.
        </p>

        <h3 class="section-title">Software License</h3>
        <p class="term-intro">
            FUSE is free software under the GNU General Public License v3 (GPLv3). The GPLv3 gives
            you the right to run, study, change and share FUSE. Nothing in these terms limits those
            rights. FUSE comes with no warranty, as sections 15 and 16 of the GPLv3 state.
            Third-party components in FUSE keep their own licenses.
        </p>
        <ul class="term-list">
            <li><strong>Plugin SDK.</strong> The plugin SDK is under the MIT License. Each SDK file has the <code>SPDX-License-Identifier: MIT</code> header.</li>
            <li><strong>Plugin exception.</strong> The FUSE Plugin Exception lets you publish a plugin under the license of your choice. Code that you copy from other parts of FUSE stays under the GPLv3.</li>
        </ul>
        <p class="term-intro">Under section 7 of the GPLv3, FUSE adds these terms to its license:</p>
        <ul class="term-list">
            <li><strong>Notices.</strong> Keep the copyright notices, the author attributions and the legal notices of FUSE in each copy.</li>
            <li><strong>Modified versions.</strong> Mark a modified version as changed. Do not present a modified version as the original FUSE.</li>
            <li><strong>Name and logo.</strong> The GPLv3 gives no right to use the FUSE name or logo. Ask us before you use them for a modified version.</li>
        </ul>

        <h3 class="section-title">Fair Play Rules</h3>
        <p class="term-intro">
            These rules apply to each plugin on the FUSE marketplace and to each FUSE account. A
            plugin breaks these rules when it gives a player an advantage over other players that the
            standard game does not give. A plugin must not:
        </p>
        <ol class="term-list numbered">
            <li><strong>Show hidden battle information.</strong> Do not show information that the game client holds but does not show to the player, such as the positions, states or loadouts of enemy vehicles. Do not add markers, outlines, or armor and weak-spot views in battle that the game does not show.</li>
            <li><strong>Remove cover.</strong> Do not remove or reduce visual or sound cover, such as terrain, buildings, foliage, smoke, fog or effects. Do not make enemy vehicles easier to see or hear than in the standard game.</li>
            <li><strong>Play for the player.</strong> Do not aim, fire, move or make decisions in place of the player. A feature that holds one input, such as cruise control, is permitted if the player starts and stops it and it does not aim, fire or make decisions.</li>
            <li><strong>Change gameplay values.</strong> Do not change vehicle, weapon, shell, ballistics or other values that decide the result of a battle.</li>
            <li><strong>Attack game integrity.</strong> Do not inject code into the game process, or change the game's executable files or memory. Do not bypass or interfere with the anti-cheat, integrity or security systems of the game. Do not access parts of the game servers that the game does not make available to players.</li>
        </ol>
        <p class="term-note">
            A feature that works in a similar way to a feature above also breaks these rules. If you
            are not sure about a feature, ask us before you publish it.
        </p>

        <h3 class="section-title">Game Content</h3>
        <ul class="term-list">
            <li>An override plugin contains only the game data that it changes or adds. Do not include unchanged game files.</li>
            <li>The game and its content belong to Wargaming. The rules of Wargaming for fan content and mods apply to your plugin.</li>
        </ul>

        <h3 class="section-title">Your Responsibility</h3>
        <p class="term-intro">
            You use FUSE and its plugins at your own risk. The game's terms can restrict or forbid
            modified files and third-party software. You are responsible for following those terms.
            Wargaming can act against a game account, and we have no control over such action. A game
            update can stop FUSE or a plugin from working.
        </p>

        <h3 class="section-title">No Obligation</h3>
        <p class="term-intro">
            FUSE is a free project that we develop in our spare time. We have no obligation to give
            support, updates or fixes. We have no obligation to keep FUSE, the marketplace or the
            online services available.
        </p>

        <h3 class="section-title">Enforcement</h3>
        <ul class="term-list">
            <li>We can remove a plugin that breaks these rules from the FUSE marketplace. We can also limit or close the account that published it.</li>
            <li>Wargaming can review plugins on the marketplace. We can also review a plugin at any time.</li>
            <li>We can remove a plugin at any time with no notice, also when it follows these rules. When Wargaming asks us to remove a plugin, we remove it. We keep these rights in all cases.</li>
            <li>These steps do not change your rights under the GPLv3.</li>
        </ul>

        <h3 class="section-title">Unofficial Project and Trademarks</h3>
        <p class="term-intro">
            FUSE is unofficial and is not endorsed by Wargaming. World of Tanks, WoT: HEAT and the
            related names, logos and game content are the property of Wargaming.
        </p>
        <p class="term-intro">
            Other names and logos in FUSE belong to their owners. FUSE uses them only to name the
            products and services that it works with. This use does not mean that an owner endorses
            FUSE or has a connection with it. These names and logos include:
        </p>
        <ul class="term-list">
            <li>Wargaming and Wargaming Game Center: Wargaming.</li>
            <li>Steam: Valve Corporation.</li>
            <li>Windows, Xbox and TypeScript: Microsoft Corporation.</li>
            <li>Discord: Discord Inc.</li>
            <li>GitHub: GitHub, Inc.</li>
            <li>Google: Google LLC.</li>
            <li>Node.js and Electron: OpenJS Foundation.</li>
            <li>OBS Studio, Rive, Vue.js, Supabase, Cloudflare, PostHog and Better Stack: their owners.</li>
        </ul>

        <h3 class="section-title">Other Terms</h3>
        <p class="outro">
            The Terms of Service and the Privacy Policy apply to FUSE accounts and to the FUSE online
            services, which include the marketplace. Contact: contact@wotheatfuse.com.
        </p>
    </div>
</template>

<style scoped src="./legal-doc.css"></style>
