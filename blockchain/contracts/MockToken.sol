// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title MockToken
/// @notice Simulated deposit token for the CircularPack demo. 18 decimals, no real value.
contract MockToken is ERC20, Ownable {
    constructor() ERC20("CircularPack Test Token", "CPT") Ownable(msg.sender) {}

    /// @notice Mints test tokens. Only the deployer (Admin) can mint.
    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
