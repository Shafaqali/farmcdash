# Current work
- [x] Merge reviewed v41 Privacy Policy and Terms & Conditions editors, public links, protected drafts, explicit publication, validation and Android metadata 1.41/build 41 without replacing existing branding, navigation, About Us photo handling or account permissions.
- [x] Apply only the missing v41 legal-page database setup. Preserve farm records, notifications, About Us content/photos, roles and superadmin membership; both pages begin unpublished with empty drafts.
- [x] All 207 tests in 43 files and isolated v39–v41 authorization/publication checks pass. Live superadmin empty-draft saves, preview, section ordering, reload, invalid-publish prevention, Profile links, anonymous empty pages and 390px layouts pass. No placeholder legal wording was published; test revisions were restored to zero.
- [ ] Enter and publish the real Privacy Policy and Terms & Conditions — waits on the superadmin's actual legal wording. Explicit publication is verified in the isolated database, not with fabricated live content.
- [ ] Publish v41 website — waits on user publishing.
- [ ] APK compilation/signing and physical Android legal-page/photo/notification checks — source archive contains no APK; Java/SDK and matching signing key unavailable here.
- [ ] Two temporary official-logo verification uploads remain private and unpublished — append-only bucket has no deletion policy; supported privileged Storage cleanup is unavailable here. No original object was changed.
