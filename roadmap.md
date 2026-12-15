# Current work
- [x] Merge reviewed v40 private About Us photos, immediate file previews, failure/retry states and account-scoped ten-minute signed links; Android metadata is 1.40/build 40.
- [x] Apply only missing published-photo reading permissions and remove the old public-bucket guard. Preserve existing save validation, content, uploaded originals, superadmin membership, animal-photo permissions and notifications.
- [x] All 198 tests in 42 files, isolated v40 authorization/publishing tests and preview build pass. Actual superadmin cover/owner uploads, cover publish/reopen, anonymous image display and draft/removed-path signing denial pass. Restore exact original content; totals remain 106 animals, 52 customers, 5 payments and 113 notifications.
- [ ] Publish v40 website — waits on user publishing.
- [ ] APK compilation/signing and physical Android photo/notification checks — source archive contains no APK; Java/SDK and matching signing key unavailable here.
- [ ] Two temporary official-logo verification uploads remain private and unpublished — append-only bucket has no deletion policy; supported privileged Storage cleanup is unavailable here. No original object was changed.
