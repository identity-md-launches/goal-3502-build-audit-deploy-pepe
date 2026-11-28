// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Minimal ERC-20 surface plus a holder-initiated supply-reducing burn the ledger requires.
/// @dev The mainnet IMD token (0xD34a…63B7, Sourcify exact match "BridgedFP", LayerZero OFT) does NOT
///      expose burn(uint256); calls to it revert, so every RunArcade purchase fails closed on mainnet.
interface IArcadeToken {
    function decimals() external view returns (uint8);
    function totalSupply() external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function burn(uint256 amount) external;
}
