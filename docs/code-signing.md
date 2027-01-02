[← README](../README.md)

# Code signing policy

Windows builds of PrintSilo are not signed yet. We plan to use free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org). This is how signing will work once the project is accepted:

- **What gets signed:** only the Windows installer (`PrintSilo-Setup-<version>.exe`), built from this repository by [GitHub Actions](../.github/workflows/build-windows.yml). Every release is approved by hand before it is signed.
- **Committers and reviewers:** [Ilya Moskovkin (TargiX)](https://github.com/TargiX). Pull requests from other people are reviewed before merging.
- **Approvers:** [Ilya Moskovkin (TargiX)](https://github.com/TargiX)

macOS builds are signed with an Apple Developer ID and notarized by Apple. Linux builds are not signed.

PrintSilo is a fork of [Printventory](https://github.com/TechJeeper/Printventory), which has [its own code signing policy](https://printventory.com/code-signing.html).

What PrintSilo sends and where: [Privacy policy](../README.md#privacy-policy).
