// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

interface ITokenHookReceiver {
    function onTokensReceived(address from, uint256 amount) external;
}

contract HookToken is ERC20 {
    mapping(address account => bool) public hookEnabled;

    constructor() ERC20("Hook Test Token", "HOOK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// @notice The caller asks to be called back whenever it receives tokens.
    function enableHook() external {
        hookEnabled[msg.sender] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (hookEnabled[to]) {
            // A revert inside the hook propagates and fails the whole transfer.
            ITokenHookReceiver(to).onTokensReceived(from, value);
        }
    }
}
